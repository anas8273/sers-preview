/**
 * SERS v8.3-S17 — Browser Companion Bridge Hub (`/account/companion`)
 *
 * Luxury Diriyah RTL Arabic control center for the SERS Companion MV3 Browser Extension:
 *   - Scoped 90-day revocable Bearer Pairing Tokens (`sers_cmp_...`, shown once, hashed server-side)
 *   - Instant single-device & all-device revocation (`revokeToken` / `revokeAllTokens`)
 *   - Sync & Evidence Capture Audit Log (`/api/companion/*`) with direct links to `/evidence`
 *   - Signed Declarative JSON Selector Pack (zero remote executable code), 5 exact `host_permissions`
 *     (zero `<all_urls>`), and Track-1 Official Excel / CSV / PDF fallback guide
 *   - Step-by-step Arabic installation guide for Chrome, Edge, and Orion iOS + `/legal/privacy`
 */
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Chrome,
  Clock,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  MonitorSmartphone,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  XCircle,
} from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  COMPANION_ACTION_KIND_LABELS_AR,
  COMPANION_ALLOWED_HOST_PERMISSIONS,
  COMPANION_BROWSER_FAMILIES,
  COMPANION_BROWSER_LABELS_AR,
  COMPANION_FORBIDDEN_SUBMIT_LABELS_AR,
  COMPANION_MAX_TOKEN_TTL_DAYS,
  COMPANION_POLICY_SUMMARY,
  COMPANION_PORTALS,
  COMPANION_PORTAL_LABELS_AR,
  COMPANION_PRIVACY_MODES,
  COMPANION_PRIVACY_MODE_LABELS_AR,
  COMPANION_SCOPES,
  COMPANION_SCOPE_LABELS_AR,
  COMPANION_SYNC_STATUSES,
  COMPANION_SYNC_STATUS_LABELS_AR,
  DEFAULT_SIGNED_SELECTOR_PACK,
  type CompanionBrowserFamily,
  type CompanionDeviceTokenDto,
  type CompanionIssuedTokenDto,
  type CompanionPortal,
  type CompanionPrivacyMode,
  type CompanionScope,
  type CompanionSyncLogDto,
  type CompanionSyncStatus,
} from "@shared/v8-s17-companion-contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";

// ─── Tab & UI Constants ──────────────────────────────────────────────────────

type CompanionTabId = "tokens" | "logs" | "policy" | "install";

interface CompanionTabDef {
  readonly id: CompanionTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

const COMPANION_TABS: readonly CompanionTabDef[] = [
  {
    id: "tokens",
    labelAr: "الربط والرموز الآمنة",
    icon: KeyRound,
  },
  {
    id: "logs",
    labelAr: "سجل المزامنة والشواهد",
    icon: Activity,
  },
  {
    id: "policy",
    labelAr: "حزمة المحددات والامتثال",
    icon: ShieldCheck,
  },
  {
    id: "install",
    labelAr: "دليل التثبيت",
    icon: MonitorSmartphone,
  },
] as const;

const SECURITY_GUARANTEE_PILLS: ReadonlyArray<{
  readonly id: string;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "no-passwords",
    labelAr: "بلا كلمات مرور للوزارات",
    icon: Lock,
  },
  {
    id: "offscreen-redaction",
    labelAr: "طمس محلي لبيانات الطلاب بـ OffscreenCanvas",
    icon: EyeOff,
  },
  {
    id: "signed-json-pack",
    labelAr: "حزمة محددات JSON موقّعة بلا كود عن بُعد",
    icon: FileCode2,
  },
  {
    id: "never-click-save",
    labelAr: "التعبئة المساعدة لا تنقر «حفظ» أبداً",
    icon: ShieldCheck,
  },
] as const;

const SYNC_STATUS_BADGE_STYLES: Readonly<Record<CompanionSyncStatus, string>> = {
  accepted:
    "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200",
  deduplicated:
    "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-200",
  rejected_pii:
    "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-200",
  circuit_breaker_tripped:
    "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200",
};

const PORTAL_BADGE_STYLES: Readonly<Record<CompanionPortal, string>> = {
  noor: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200",
  madrasati:
    "border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200",
  hadori:
    "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200",
  faris:
    "border-indigo-200 bg-indigo-50 text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200",
};

const SYNC_STATUS_SHORT_AR: Readonly<Record<CompanionSyncStatus, string>> = {
  accepted: "مقبول",
  deduplicated: "مكرر",
  rejected_pii: "مرفوض PII",
  circuit_breaker_tripped: "قاطع الدائرة",
};

// ─── Formatting & Clipboard Helpers ──────────────────────────────────────────

function fmtText(value: string, mode: NumeralMode): string {
  return formatNumeralString(value, mode);
}

function fmtNum(value: number, mode: NumeralMode): string {
  return formatNumeralString(String(value), mode);
}

function fmtIsoDateTime(iso: string | null | undefined, mode: NumeralMode): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return fmtText(iso, mode);
  }
  const formatted = new Intl.DateTimeFormat("ar-SA", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
  return fmtText(formatted, mode);
}

async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy fallback
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function extractErrorMessage(err: unknown, fallbackAr: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallbackAr;
}

// ─── Main Page Component ─────────────────────────────────────────────────────

export default function CompanionBridgePage() {
  const { user, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [activeTab, setActiveTab] = useState<CompanionTabId>("tokens");
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Token issuance form state
  const [deviceLabelAr, setDeviceLabelAr] = useState<string>("");
  const [browserFamily, setBrowserFamily] = useState<CompanionBrowserFamily>("chrome");
  const [privacyMode, setPrivacyMode] = useState<CompanionPrivacyMode>("aggregates_only");
  const [selectedScopes, setSelectedScopes] = useState<readonly CompanionScope[]>([
    "evidence_capture",
    "kpi_sync",
    "hadori_waiting",
    "assisted_prefill",
  ]);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  // One-time revealed token state (never persisted to storage)
  const [issuedToken, setIssuedToken] = useState<CompanionIssuedTokenDto | null>(null);
  const [copiedToken, setCopiedToken] = useState<boolean>(false);
  const [copiedSig, setCopiedSig] = useState<boolean>(false);

  // Revocation state
  const [revokingTokenId, setRevokingTokenId] = useState<number | null>(null);
  const [confirmRevokeAllOpen, setConfirmRevokeAllOpen] = useState<boolean>(false);

  // Sync log filters
  const [portalFilter, setPortalFilter] = useState<"all" | CompanionPortal>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | CompanionSyncStatus>("all");

  useEffect(() => {
    document.title = "جسر سيرس المرافق (Companion Bridge) | منصة سيرس SERS";
  }, []);

  // ─── Queries ───────────────────────────────────────────────────────────────

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    enabled: Boolean(user),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const overviewQuery = trpc.companion.getOverview.useQuery(undefined, {
    enabled: Boolean(user),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const syncLogsQuery = trpc.companion.listSyncLogs.useQuery(
    {
      limit: 50,
      ...(portalFilter !== "all" ? { portal: portalFilter } : {}),
      ...(statusFilter !== "all" ? { status: statusFilter } : {}),
    },
    {
      enabled: Boolean(user),
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const selectorPackQuery = trpc.companion.getSelectorPack.useQuery(undefined, {
    enabled: Boolean(user),
    retry: false,
    refetchOnWindowFocus: false,
  });

  // ─── Mutations ─────────────────────────────────────────────────────────────

  const invalidateCompanionData = useCallback(async () => {
    await Promise.all([
      utils.companion.getOverview.invalidate(),
      utils.companion.listTokens.invalidate(),
      utils.companion.listSyncLogs.invalidate(),
    ]);
  }, [utils]);

  const createTokenMut = trpc.companion.createPairingToken.useMutation({
    onSuccess: async (result) => {
      setIssuedToken(result);
      setCopiedToken(false);
      setDeviceLabelAr("");
      toast.success("تم إصدار رمز الربط الآمن بنجاح. انسخه الآن؛ لن يُعرض مرة أخرى.");
      await invalidateCompanionData();
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err, "تعذر إصدار رمز الربط الآمن."));
    },
  });

  const revokeTokenMut = trpc.companion.revokeToken.useMutation({
    onSuccess: async () => {
      toast.success("تم إلغاء صلاحية الجهاز فوراً وإيقاف رمزه.");
      await invalidateCompanionData();
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err, "تعذر إلغاء الرمز المحدد."));
    },
    onSettled: () => {
      setRevokingTokenId(null);
    },
  });

  const revokeAllMut = trpc.companion.revokeAllTokens.useMutation({
    onSuccess: async (result) => {
      setConfirmRevokeAllOpen(false);
      setIssuedToken(null);
      toast.success(
        fmtText(
          `تم إلغاء جميع الأجهزة النشطة فوراً (${result.revokedCount} جهاز).`,
          numeralMode,
        ),
      );
      await invalidateCompanionData();
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err, "تعذر إلغاء جميع الأجهزة."));
    },
  });

  // ─── Derived View Data ─────────────────────────────────────────────────────

  const orgs = orgsQuery.data ?? [];
  const overview = overviewQuery.data;
  const tokens: readonly CompanionDeviceTokenDto[] = overview?.tokens ?? [];
  const activeTokens = useMemo(() => tokens.filter((t) => t.isActive), [tokens]);
  const logs: readonly CompanionSyncLogDto[] = syncLogsQuery.data ?? overview?.recentLogs ?? [];
  const policy = overview?.policy ?? COMPANION_POLICY_SUMMARY;
  const selectorPack = selectorPackQuery.data ?? overview?.selectorPack;
  const activeManifest = selectorPack?.manifest ?? DEFAULT_SIGNED_SELECTOR_PACK;
  const signatureHex = selectorPack?.signatureHex ?? "";

  const stats = overview?.stats ?? {
    activeTokensCount: 0,
    revokedTokensCount: 0,
    totalSyncCount: 0,
    evidenceCapturedCount: 0,
    piiRejectedCount: 0,
    circuitBreakerTripsCount: 0,
    totalRedactedPiiItems: 0,
  };

  // ─── Accessible RTL Tab Navigation ─────────────────────────────────────────

  const selectTabWithScroll = useCallback((idx: number) => {
    const tab = COMPANION_TABS[idx];
    if (!tab) return;
    setActiveTab(tab.id);
    const btn = tabButtonRefs.current[idx];
    if (btn) {
      btn.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, []);

  const handleTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
      const count = COMPANION_TABS.length;
      let nextIdx: number | null = null;
      // In RTL, ArrowLeft advances forward and ArrowRight moves backward
      if (event.key === "ArrowLeft") {
        nextIdx = (currentIdx + 1) % count;
      } else if (event.key === "ArrowRight") {
        nextIdx = (currentIdx - 1 + count) % count;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = count - 1;
      }
      if (nextIdx !== null) {
        event.preventDefault();
        selectTabWithScroll(nextIdx);
        tabButtonRefs.current[nextIdx]?.focus();
      }
    },
    [selectTabWithScroll],
  );

  // ─── Handlers ──────────────────────────────────────────────────────────────

  const handleToggleScope = useCallback((scope: CompanionScope) => {
    setSelectedScopes((prev) => {
      if (prev.includes(scope)) {
        if (prev.length === 1) {
          toast.error("يجب اختيار صلاحية واحدة على الأقل لرمز الربط.");
          return prev;
        }
        return prev.filter((item) => item !== scope);
      }
      return [...prev, scope];
    });
  }, []);

  const handleCreateTokenSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmedLabel = deviceLabelAr.trim();
      if (trimmedLabel.length < 3) {
        toast.error("أدخل اسماً واضحاً للجهاز (3 أحرف على الأقل).");
        return;
      }
      if (selectedScopes.length === 0) {
        toast.error("اختر صلاحية واحدة على الأقل قبل إصدار الرمز.");
        return;
      }
      createTokenMut.mutate({
        deviceLabelAr: trimmedLabel,
        browserFamily,
        privacyMode,
        scopes: [...selectedScopes],
        ...(selectedOrgId ? { organizationId: selectedOrgId } : {}),
      });
    },
    [browserFamily, createTokenMut, deviceLabelAr, privacyMode, selectedOrgId, selectedScopes],
  );

  const handleCopyPlainToken = useCallback(async () => {
    if (!issuedToken) return;
    const ok = await copyTextSafely(issuedToken.plainToken);
    if (ok) {
      setCopiedToken(true);
      toast.success("تم نسخ رمز الربط إلى الحافظة. الصقه في اللوحة الجانبية للإضافة.");
    } else {
      toast.error("تعذر النسخ التلقائي؛ حدّد الرمز وانسخه يدوياً.");
    }
  }, [issuedToken]);

  const handleCopySignature = useCallback(async () => {
    if (!signatureHex) return;
    const ok = await copyTextSafely(signatureHex);
    if (ok) {
      setCopiedSig(true);
      toast.success("تم نسخ توقيع HMAC لحزمة المحددات.");
      window.setTimeout(() => setCopiedSig(false), 2500);
    } else {
      toast.error("تعذر النسخ التلقائي.");
    }
  }, [signatureHex]);

  const handleRevokeOne = useCallback(
    (tokenId: number) => {
      setRevokingTokenId(tokenId);
      revokeTokenMut.mutate({ tokenId });
    },
    [revokeTokenMut],
  );

  // ─── Unauthenticated Guard ─────────────────────────────────────────────────

  if (!user && !authLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="companion-bridge-page"
        className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 text-slate-900 sm:px-6 lg:pt-6 dark:bg-slate-950 dark:text-slate-100"
      >
        <div className="mx-auto max-w-4xl">
          <section className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-6 text-white shadow-sm">
            <h1
              className="text-2xl font-black text-white dark:text-white sm:text-3xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              جسر سيرس المرافق (SERS Companion Bridge)
            </h1>
            <p className="mt-2 text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90">
              يلزم تسجيل الدخول لإصدار رموز الربط الآمنة ومراجعة سجل المزامنة والتقاط الشواهد.
            </p>
            <a
              href={getLoginUrl()}
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#F3DFA2] px-5 py-2.5 text-xs font-black text-[#063330] transition hover:bg-[#f7e8b9]"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              تسجيل الدخول للمتابعة
            </a>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="companion-bridge-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 text-slate-900 sm:px-6 lg:pt-6 dark:bg-slate-950 dark:text-slate-100"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* 1. Luxury Diriyah Emerald/Gold Mobile-Safe Hero + 4 Security Guarantee Pills */}
        <header
          data-testid="companion-hero-banner"
          className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm sm:p-6"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Puzzle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  SERS Companion Bridge · MV3
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F3DFA2]/45 bg-[#F3DFA2]/15 px-3 py-1 text-xs font-bold text-[#F3DFA2]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {fmtText(
                    `متوافق مع PDPL · صلاحية الرمز حتى ${COMPANION_MAX_TOKEN_TTL_DAYS} يوماً`,
                    numeralMode,
                  )}
                </span>
              </div>

              <h1
                data-testid="companion-hero-heading"
                className="mt-3 text-2xl font-black leading-snug text-white dark:text-white sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                جسر سيرس المرافق للأنظمة التعليمية (نور · مدرستي · حضوري · فارس)
              </h1>

              <p
                data-testid="companion-hero-subtitle"
                className="mt-2 max-w-3xl text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90"
              >
                مركز التحكم الآمن لإضافة المتصفح المرافقة: أصدر رموز ربط قابلة للإلغاء الفوري،
                راقب سجل التقاط الشواهد المطموسة محلياً ومزامنة المؤشرات، وتحقّق من حزمة المحددات
                الموقّعة دون أي كلمات مرور وزارية أو كشط آلي.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              <Link
                href="/account"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-bold text-white transition hover:bg-white/20"
              >
                العودة للحساب
              </Link>
              <Link
                href="/evidence"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#F3DFA2] px-3.5 text-xs font-black text-[#063330] transition hover:bg-[#f7e8b9]"
              >
                مكتبة الشواهد
              </Link>
            </div>
          </div>

          {/* 4 Security Guarantee Pills */}
          <ul
            data-testid="companion-security-pills"
            aria-label="ضمانات الأمان والخصوصية الأربعة"
            className="mt-4 grid grid-cols-1 gap-2 border-t border-white/15 pt-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            {SECURITY_GUARANTEE_PILLS.map((pill) => {
              const Icon = pill.icon;
              return (
                <li
                  key={pill.id}
                  data-testid={`security-pill-${pill.id}`}
                  className="flex min-w-0 items-center gap-2 rounded-xl border border-white/15 bg-emerald-950/50 px-3 py-2.5 text-xs font-bold text-emerald-50"
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#F3DFA2]" aria-hidden="true" />
                  <span className="min-w-0 leading-5">{pill.labelAr}</span>
                </li>
              );
            })}
          </ul>

          {/* Live Overview Stats Strip */}
          <div
            data-testid="companion-stats-strip"
            className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4"
          >
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">الأجهزة المربوطة النشطة</p>
              <p
                data-testid="stat-active-tokens"
                className="mt-0.5 text-xl font-black text-[#F3DFA2] tabular-nums"
              >
                {fmtNum(stats.activeTokensCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">عمليات المزامنة المسجّلة</p>
              <p
                data-testid="stat-total-syncs"
                className="mt-0.5 text-xl font-black text-white tabular-nums"
              >
                {fmtNum(stats.totalSyncCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">الشواهد الملتقطة للمراجعة</p>
              <p
                data-testid="stat-evidence-captured"
                className="mt-0.5 text-xl font-black text-emerald-200 tabular-nums"
              >
                {fmtNum(stats.evidenceCapturedCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">عناصر PII مطموسة محلياً</p>
              <p
                data-testid="stat-redacted-pii"
                className="mt-0.5 text-xl font-black text-white tabular-nums"
              >
                {fmtNum(stats.totalRedactedPiiItems, numeralMode)}
              </p>
            </div>
          </div>
        </header>

        {/* 2. Four Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          <div
            role="tablist"
            aria-label="أقسام جسر سيرس المرافق"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {COMPANION_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`companion-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`companion-tab-${tab.id}`}
                  onClick={() => selectTabWithScroll(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 [scroll-snap-align:start] items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-[#F3DFA2]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? "text-[#F3DFA2]" : "text-slate-500 dark:text-slate-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">{fmtText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Loading / Error Banner */}
        {overviewQuery.isLoading && (
          <div
            role="status"
            aria-busy="true"
            className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <Loader2 className="h-4 w-4 animate-spin text-[#0D5C46]" aria-hidden="true" />
            جاري تحميل بيانات جسر سيرس المرافق...
          </div>
        )}

        {overviewQuery.error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>تعذر تحميل بيانات جسر سيرس المرافق: {overviewQuery.error.message}</span>
          </div>
        )}

        {/* 3. Active Tab Panel */}
        <div
          role="tabpanel"
          id={`companion-panel-${activeTab}`}
          aria-labelledby={`companion-tab-${activeTab}`}
          className="min-w-0"
        >
          {/* ══════════════════ TAB 1: Pairing Tokens ══════════════════ */}
          {activeTab === "tokens" && (
            <div className="space-y-6">
              {/* One-Time Issued Token Reveal Box */}
              {issuedToken && (
                <section
                  data-testid="companion-issued-token-box"
                  aria-live="polite"
                  className="rounded-3xl border-2 border-emerald-500 bg-gradient-to-l from-emerald-50 via-white to-emerald-50/70 p-5 shadow-sm dark:border-emerald-500/80 dark:from-emerald-950/70 dark:via-slate-900 dark:to-emerald-950/40"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0D5C46] px-3 py-1 text-xs font-black text-white">
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                          تم إصدار رمز الربط الآمن بنجاح
                        </span>
                        <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                          {issuedToken.token.deviceLabelAr}
                        </span>
                      </div>
                      <p
                        data-testid="companion-issued-token-warning"
                        className="mt-2 flex items-center gap-1.5 text-xs font-extrabold text-amber-900 dark:text-amber-200"
                      >
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                        يُعرض الرمز مرة واحدة فقط ولا يُخزّن نصياً في الخادم — انسخه الآن والصقه في
                        اللوحة الجانبية لإضافة المتصفح.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIssuedToken(null)}
                      className="inline-flex min-h-9 shrink-0 items-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      إخفاء الرمز بعد النسخ
                    </button>
                  </div>

                  <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <code
                      dir="ltr"
                      data-testid="companion-plain-token-value"
                      className="block min-w-0 flex-1 overflow-x-auto rounded-2xl border border-emerald-300 bg-emerald-950 px-4 py-3 font-mono text-xs font-bold text-[#F3DFA2] select-all sm:text-sm"
                    >
                      {issuedToken.plainToken}
                    </code>
                    <button
                      type="button"
                      data-testid="btn-copy-pairing-token"
                      onClick={() => void handleCopyPlainToken()}
                      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-black text-white transition hover:bg-[#094736] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
                    >
                      {copiedToken ? (
                        <>
                          <Check className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                          تم النسخ بنجاح
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                          نسخ الرمز بنقرة واحدة
                        </>
                      )}
                    </button>
                  </div>
                </section>
              )}

              {/* Create Scoped 90-Day Pairing Token Form */}
              <section
                aria-labelledby="create-token-heading"
                className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2
                      id="create-token-heading"
                      className="text-base font-black text-slate-900 dark:text-white"
                    >
                      {fmtText(
                        `إصدار رمز ربط آمن لجهاز جديد (صلاحية ${COMPANION_MAX_TOKEN_TTL_DAYS} يوماً قابلة للإلغاء الفوري)`,
                        numeralMode,
                      )}
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-400">
                      يُربط كل متصفح برمز Bearer مستقل بصلاحيات محددة دون الحاجة لحفظ أي كلمة مرور
                      لبوابات نور أو مدرستي أو حضوري أو فارس.
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-extrabold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    تجزئة SHA-256 بالخادم
                  </span>
                </div>

                <form
                  onSubmit={handleCreateTokenSubmit}
                  data-testid="companion-create-token-form"
                  className="mt-5 space-y-5"
                >
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <label className="block space-y-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <span>اسم الجهاز / المتصفح (للتعريف في السجل)</span>
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={120}
                        data-testid="input-device-label"
                        value={deviceLabelAr}
                        onChange={(e) => setDeviceLabelAr(e.target.value)}
                        placeholder="مثال: متصفح جهاز المدرسة — وكيل الشؤون التعليمية"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </label>

                    <label className="block space-y-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <span>المتصفح المستهدف</span>
                      <select
                        aria-label="المتصفح المستهدف"
                        data-testid="select-browser-family"
                        value={browserFamily}
                        onChange={(e) =>
                          setBrowserFamily(e.target.value as CompanionBrowserFamily)
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {COMPANION_BROWSER_FAMILIES.map((family) => (
                          <option key={family} value={family}>
                            {COMPANION_BROWSER_LABELS_AR[family]}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <span>نطاق المدرسة (اختياري)</span>
                      <div className="relative">
                        <Building2
                          className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                        <select
                          aria-label="نطاق المدرسة لرمز الربط"
                          data-testid="select-token-org"
                          value={selectedOrgId ?? ""}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setSelectedOrgId(raw ? Number(raw) : undefined);
                          }}
                          className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-9 pl-3 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="">مساحتي الشخصية</option>
                          {orgs.map((org) => (
                            <option key={org.id} value={org.id}>
                              {org.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>
                  </div>

                  {/* Privacy Mode Selector */}
                  <fieldset className="space-y-2">
                    <legend className="text-xs font-black text-slate-800 dark:text-slate-200">
                      وضع الخصوصية ومعالجة البيانات المحلية (PDPL)
                    </legend>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {COMPANION_PRIVACY_MODES.map((modeKey) => {
                        const info = COMPANION_PRIVACY_MODE_LABELS_AR[modeKey];
                        const isChecked = privacyMode === modeKey;
                        return (
                          <label
                            key={modeKey}
                            data-testid={`privacy-mode-${modeKey}`}
                            className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition ${
                              isChecked
                                ? "border-[#0D5C46] bg-emerald-50/70 ring-1 ring-[#0D5C46] dark:border-emerald-500 dark:bg-emerald-950/40"
                                : "border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950/60"
                            }`}
                          >
                            <input
                              type="radio"
                              name="companion-privacy-mode"
                              value={modeKey}
                              checked={isChecked}
                              onChange={() => setPrivacyMode(modeKey)}
                              className="mt-1 h-4 w-4 accent-[#0D5C46]"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-black text-slate-900 dark:text-white">
                                {info.titleAr}
                              </p>
                              <p className="mt-1 text-[11px] leading-5 text-slate-600 dark:text-slate-400">
                                {info.descriptionAr}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* Scope Checkboxes */}
                  <fieldset className="space-y-2">
                    <legend className="text-xs font-black text-slate-800 dark:text-slate-200">
                      الصلاحيات الممنوحة لهذا الجهاز (Scopes)
                    </legend>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {COMPANION_SCOPES.map((scope) => {
                        const meta = COMPANION_SCOPE_LABELS_AR[scope];
                        const checked = selectedScopes.includes(scope);
                        return (
                          <label
                            key={scope}
                            data-testid={`scope-checkbox-${scope}`}
                            className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition ${
                              checked
                                ? "border-[#0D5C46]/70 bg-emerald-50/50 dark:border-emerald-600 dark:bg-emerald-950/30"
                                : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950/40"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleScope(scope)}
                              className="mt-1 h-4 w-4 rounded accent-[#0D5C46]"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-black text-slate-900 dark:text-white">
                                {meta.titleAr}
                              </p>
                              <p className="mt-1 text-[11px] leading-5 text-slate-600 dark:text-slate-400">
                                {meta.descriptionAr}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                    <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                      يمكنك إلغاء أي جهاز بنقرة واحدة في أي لحظة (مثلاً عند العمل على جهاز معمل مشترك).
                    </p>
                    <button
                      type="submit"
                      data-testid="btn-create-pairing-token"
                      disabled={createTokenMut.isPending || deviceLabelAr.trim().length < 3}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#094736] disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
                    >
                      {createTokenMut.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <KeyRound className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                      )}
                      {createTokenMut.isPending
                        ? "جاري إصدار الرمز الآمن..."
                        : fmtText(
                            `إصدار رمز ربط آمن (${COMPANION_MAX_TOKEN_TTL_DAYS} يوماً)`,
                            numeralMode,
                          )}
                    </button>
                  </div>
                </form>
              </section>

              {/* Active & Revoked Tokens Table */}
              <section
                aria-labelledby="tokens-table-heading"
                className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2
                      id="tokens-table-heading"
                      className="text-base font-black text-slate-900 dark:text-white"
                    >
                      {fmtText(
                        `الأجهزة والرموز الصادرة (${tokens.length})`,
                        numeralMode,
                      )}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      {fmtText(
                        `نشط حالياً: ${activeTokens.length} · ملغى أو منتهي: ${tokens.length - activeTokens.length}`,
                        numeralMode,
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void overviewQuery.refetch()}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      تحديث
                    </button>
                    <button
                      type="button"
                      data-testid="btn-revoke-all-tokens"
                      disabled={activeTokens.length === 0 || revokeAllMut.isPending}
                      onClick={() => setConfirmRevokeAllOpen(true)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-black text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      إلغاء جميع الأجهزة
                    </button>
                  </div>
                </div>

                {tokens.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-950/40">
                    <KeyRound
                      className="mx-auto h-8 w-8 text-slate-400 dark:text-slate-500"
                      aria-hidden="true"
                    />
                    <p className="mt-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                      لا توجد أجهزة مربوطة حتى الآن
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      أصدر أول رمز ربط آمن من النموذج أعلاه ثم الصقه في اللوحة الجانبية لإضافة
                      SERS Companion.
                    </p>
                  </div>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby="tokens-table-heading"
                    data-testid="companion-tokens-table"
                    className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700"
                  >
                    <table className="w-full min-w-[700px] border-collapse text-right text-xs">
                      <caption className="sr-only">
                        جدول رموز الربط النشطة والملغاة لجسر سيرس المرافق
                      </caption>
                      <thead className="bg-slate-50 text-[11px] font-black text-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
                        <tr>
                          <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                            الجهاز والمتصفح
                          </th>
                          <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                            بادئة الرمز
                          </th>
                          <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                            الصلاحيات والخصوصية
                          </th>
                          <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                            آخر استخدام / الانتهاء
                          </th>
                          <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                            الحالة
                          </th>
                          <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                            الإجراء
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                        {tokens.map((token) => (
                          <tr
                            key={token.id}
                            data-testid={`companion-token-row-${token.id}`}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <th scope="row" className="px-3.5 py-3 text-right font-bold text-slate-900 dark:text-white">
                              <p className="font-black">{token.deviceLabelAr}</p>
                              <p className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                {COMPANION_BROWSER_LABELS_AR[token.browserFamily]}
                              </p>
                            </th>
                            <td className="px-3.5 py-3">
                              <code
                                dir="ltr"
                                className="inline-block rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-emerald-200"
                              >
                                {token.tokenPrefix}••••
                              </code>
                            </td>
                            <td className="px-3.5 py-3">
                              <div className="flex flex-wrap gap-1">
                                {token.scopes.map((scope) => (
                                  <span
                                    key={scope}
                                    className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
                                  >
                                    {COMPANION_SCOPE_LABELS_AR[scope].titleAr}
                                  </span>
                                ))}
                              </div>
                              <p className="mt-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                {COMPANION_PRIVACY_MODE_LABELS_AR[token.privacyMode].titleAr}
                              </p>
                            </td>
                            <td className="px-3.5 py-3 text-[11px] text-slate-600 dark:text-slate-300">
                              <p>
                                آخر استخدام: {fmtIsoDateTime(token.lastUsedAt, numeralMode)}
                              </p>
                              <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                                ينتهي في: {fmtIsoDateTime(token.expiresAt, numeralMode)}
                              </p>
                            </td>
                            <td className="px-3.5 py-3">
                              {token.isActive ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  نشط
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  <XCircle className="h-3 w-3" aria-hidden="true" />
                                  {token.revokedAt ? "ملغى" : "منتهي"}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-3">
                              {token.isActive ? (
                                <button
                                  type="button"
                                  data-testid={`btn-revoke-token-${token.id}`}
                                  disabled={revokingTokenId === token.id}
                                  onClick={() => handleRevokeOne(token.id)}
                                  className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 text-[11px] font-black text-rose-800 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                                >
                                  {revokingTokenId === token.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <XCircle className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  إلغاء فوري
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">
                                  {token.revokedAt
                                    ? fmtIsoDateTime(token.revokedAt, numeralMode)
                                    : "—"}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ══════════════════ TAB 2: Sync & Evidence Audit Log ══════════════════ */}
          {activeTab === "logs" && (
            <section
              aria-labelledby="sync-logs-heading"
              className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2
                    id="sync-logs-heading"
                    className="text-base font-black text-slate-900 dark:text-white"
                  >
                    سجل المزامنة والتقاط الشواهد (`/api/companion/*`)
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-400">
                    سجل تدقيق لحظي لكل عملية صادرة من الإضافة المرافقة مع إحصاء العناصر المطموسة
                    محلياً وروابط مباشرة للشواهد المحفوظة للمراجعة.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void syncLogsQuery.refetch()}
                  className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  تحديث السجل
                </button>
              </div>

              {/* Portal & Status Filters */}
              <div className="mt-4 flex flex-col gap-3 border-y border-slate-100 py-3.5 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حسب البوابة الوزارية">
                  <span className="ml-1 text-[11px] font-black text-slate-500 dark:text-slate-400">
                    البوابة:
                  </span>
                  <button
                    type="button"
                    aria-pressed={portalFilter === "all"}
                    onClick={() => setPortalFilter("all")}
                    className={`min-h-8 rounded-lg px-2.5 text-xs font-bold transition ${
                      portalFilter === "all"
                        ? "bg-[#0D5C46] text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    الكل
                  </button>
                  {COMPANION_PORTALS.map((portal) => (
                    <button
                      key={portal}
                      type="button"
                      aria-pressed={portalFilter === portal}
                      onClick={() => setPortalFilter(portal)}
                      className={`min-h-8 rounded-lg px-2.5 text-xs font-bold transition ${
                        portalFilter === portal
                          ? "bg-[#0D5C46] text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                      }`}
                    >
                      {COMPANION_PORTAL_LABELS_AR[portal]}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حسب حالة المزامنة">
                  <span className="ml-1 text-[11px] font-black text-slate-500 dark:text-slate-400">
                    الحالة:
                  </span>
                  <button
                    type="button"
                    aria-pressed={statusFilter === "all"}
                    onClick={() => setStatusFilter("all")}
                    className={`min-h-8 rounded-lg px-2.5 text-xs font-bold transition ${
                      statusFilter === "all"
                        ? "bg-[#0D5C46] text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    جميع الحالات
                  </button>
                  {COMPANION_SYNC_STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={statusFilter === status}
                      onClick={() => setStatusFilter(status)}
                      className={`min-h-8 rounded-lg px-2.5 text-xs font-bold transition ${
                        statusFilter === status
                          ? "bg-[#0D5C46] text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                      }`}
                    >
                      {SYNC_STATUS_SHORT_AR[status]}
                    </button>
                  ))}
                </div>
              </div>

              {syncLogsQuery.isLoading ? (
                <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  جاري تحميل سجل المزامنة...
                </div>
              ) : logs.length === 0 ? (
                <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-950/40">
                  <Activity
                    className="mx-auto h-8 w-8 text-slate-400 dark:text-slate-500"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                    لا توجد عمليات مسجّلة مطابقة للتصفية الحالية
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    ستظهر هنا تلقائياً كل عمليات التقاط الشواهد ومزامنة المؤشرات وجسر حضوري وتدقيق
                    التعبئة المساعدة فور تشغيلها من الإضافة.
                  </p>
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="sync-logs-heading"
                  data-testid="companion-sync-logs-table"
                  className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700"
                >
                  <table className="w-full min-w-[760px] border-collapse text-right text-xs">
                    <caption className="sr-only">
                      سجل عمليات المزامنة والتقاط الشواهد عبر جسر سيرس المرافق
                    </caption>
                    <thead className="bg-slate-50 text-[11px] font-black text-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
                      <tr>
                        <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                          البوابة ونوع العملية
                        </th>
                        <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                          الرقم الوزاري للمدرسة
                        </th>
                        <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                          عناصر PII المطموسة
                        </th>
                        <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                          الحالة
                        </th>
                        <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                          الملخص والشاهد
                        </th>
                        <th scope="col" className="border-b border-slate-200 px-3.5 py-3 dark:border-slate-700">
                          التوقيت
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                      {logs.map((log) => (
                        <tr
                          key={log.id}
                          data-testid={`companion-sync-log-row-${log.id}`}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <th scope="row" className="px-3.5 py-3 text-right font-bold">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-black ${PORTAL_BADGE_STYLES[log.portal]}`}
                            >
                              {COMPANION_PORTAL_LABELS_AR[log.portal]}
                            </span>
                            <p className="mt-1 text-xs font-black text-slate-900 dark:text-white">
                              {COMPANION_ACTION_KIND_LABELS_AR[log.actionKind]}
                            </p>
                          </th>
                          <td className="px-3.5 py-3 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300">
                            {log.schoolMinistryCode
                              ? fmtText(log.schoolMinistryCode, numeralMode)
                              : "—"}
                          </td>
                          <td className="px-3.5 py-3 tabular-nums">
                            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-black text-slate-800 dark:bg-slate-800 dark:text-emerald-200">
                              <EyeOff className="h-3 w-3 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                              {fmtNum(log.piiRedactedCount, numeralMode)}
                            </span>
                          </td>
                          <td className="px-3.5 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black ${SYNC_STATUS_BADGE_STYLES[log.status]}`}
                            >
                              {log.status === "accepted" && (
                                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              )}
                              {log.status === "rejected_pii" && (
                                <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                              )}
                              {log.status === "circuit_breaker_tripped" && (
                                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                              )}
                              {COMPANION_SYNC_STATUS_LABELS_AR[log.status]}
                            </span>
                          </td>
                          <td className="max-w-xs px-3.5 py-3">
                            <p className="text-xs leading-5 text-slate-700 dark:text-slate-300">
                              {fmtText(log.summaryAr, numeralMode)}
                            </p>
                            {log.evidenceAssetId !== null && (
                              <Link
                                href="/evidence"
                                data-testid={`companion-log-evidence-link-${log.id}`}
                                className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-black text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                              >
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                {fmtText(
                                  `فتح الشاهد #${log.evidenceAssetId} في مكتبة الشواهد`,
                                  numeralMode,
                                )}
                              </Link>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              {fmtIsoDateTime(log.createdAt, numeralMode)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* ══════════════════ TAB 3: Signed Selector Pack & MV3 / PDPL Compliance ══════════════════ */}
          {activeTab === "policy" && (
            <div className="space-y-6">
              {/* Signed Declarative JSON Selector Pack */}
              <section
                aria-labelledby="selector-pack-heading"
                data-testid="companion-selector-pack-card"
                className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8A24B]/50 bg-[#FFFBF0] px-3 py-1 text-[11px] font-black text-amber-950 dark:bg-amber-950/40 dark:text-[#F3DFA2]">
                      <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                      حزمة محددات تصريحية JSON فقط · صفر كود تنفيذي عن بُعد
                    </span>
                    <h2
                      id="selector-pack-heading"
                      className="mt-2 text-base font-black text-slate-900 dark:text-white"
                    >
                      {fmtText(
                        `الحزمة النشطة: الإصدار ${activeManifest.version}`,
                        numeralMode,
                      )}
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-400">
                      تستخدم الإضافة ملف محددات JSON موقّع رقمياً بـ HMAC-SHA256 مع قاطع دائرة
                      فوري (Canary Threshold: {fmtNum(Math.round(activeManifest.canaryThreshold * 100), numeralMode)}%) يوقف الجسر تلقائياً عند أي تغيير في تخطيط البوابات.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 sm:shrink-0">
                    <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-black text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      executableCodeAllowed: false
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-black text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      neverAutoClickSave: true
                    </span>
                  </div>
                </div>

                {/* HMAC Signature Preview */}
                <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-slate-700 dark:text-slate-300">
                      معاينة التوقيع الرقمي للحزمة (HMAC-SHA256)
                    </span>
                    {signatureHex && (
                      <button
                        type="button"
                        onClick={() => void handleCopySignature()}
                        className="inline-flex items-center gap-1 text-[11px] font-black text-[#0D5C46] hover:underline dark:text-[#F3DFA2]"
                      >
                        {copiedSig ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copiedSig ? "تم النسخ" : "نسخ التوقيع"}
                      </button>
                    )}
                  </div>
                  <code
                    dir="ltr"
                    data-testid="selector-pack-signature-preview"
                    className="mt-2 block overflow-x-auto font-mono text-xs font-bold text-slate-900 dark:text-emerald-200"
                  >
                    {signatureHex
                      ? `${signatureHex.slice(0, 32)}...${signatureHex.slice(-16)}`
                      : "يتم احتساب التوقيع الرقمي للحزمة من الخادم عند الاتصال"}
                  </code>
                  <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    آخر تحديث للحزمة: {fmtIsoDateTime(activeManifest.updatedAtIso, numeralMode)} ·
                    الأزرار المحظور النقر عليها تلقائياً:{" "}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {COMPANION_FORBIDDEN_SUBMIT_LABELS_AR.join(" · ")}
                    </strong>
                  </p>
                </div>

                {/* 4 Portals Selector Summary */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {COMPANION_PORTALS.map((portal) => {
                    const rule = activeManifest.portals[portal];
                    const totalAnchors =
                      rule.anchors.tier1SemanticAria.length +
                      rule.anchors.tier2ArabicLabelText.length +
                      rule.anchors.tier3StructuralCss.length;
                    return (
                      <article
                        key={portal}
                        className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-950/60"
                      >
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-black ${PORTAL_BADGE_STYLES[portal]}`}
                        >
                          {COMPANION_PORTAL_LABELS_AR[portal]}
                        </span>
                        <p
                          dir="ltr"
                          className="mt-2 truncate font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300"
                        >
                          {rule.hostPattern}
                        </p>
                        <dl className="mt-2.5 space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                          <div className="flex justify-between">
                            <dt>مرتكزات التحقق:</dt>
                            <dd className="font-black text-slate-900 dark:text-white">
                              {fmtNum(totalAnchors, numeralMode)}
                            </dd>
                          </div>
                          <div className="flex justify-between">
                            <dt>حد قاطع الدائرة:</dt>
                            <dd className="font-black text-slate-900 dark:text-white">
                              {fmtNum(rule.minCanaryAnchors, numeralMode)}
                            </dd>
                          </div>
                          <div className="flex justify-between">
                            <dt>مرشّحات طمس PII:</dt>
                            <dd className="font-black text-emerald-800 dark:text-emerald-300">
                              {fmtNum(rule.piiLabelAnchorsAr.length, numeralMode)}
                            </dd>
                          </div>
                        </dl>
                      </article>
                    );
                  })}
                </div>
              </section>

              {/* Exact 5 Allowed Host Permissions (Zero <all_urls>) */}
              <section
                aria-labelledby="host-permissions-heading"
                data-testid="companion-host-permissions-card"
                className="rounded-3xl border border-emerald-200 bg-emerald-50/50 p-5 shadow-xs dark:border-emerald-800/70 dark:bg-emerald-950/30"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2
                      id="host-permissions-heading"
                      className="flex items-center gap-2 text-base font-black text-slate-900 dark:text-white"
                    >
                      <Globe className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                      {fmtText(
                        `صلاحيات النطاقات المسموحة حصراً (${COMPANION_ALLOWED_HOST_PERMISSIONS.length} نطاقات رسمية فقط)`,
                        numeralMode,
                      )}
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-slate-700 dark:text-slate-300">
                      لا تطلب الإضافة صلاحية <code dir="ltr">&lt;all_urls&gt;</code> إطلاقاً، ولا
                      تعمل على أي موقع خارج البوابات التعليمية السعودية ومنصة سيرس.
                    </p>
                  </div>
                  <span
                    data-testid="zero-all-urls-badge"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0D5C46] px-3 py-1 text-xs font-black text-[#F3DFA2]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    صفر &lt;all_urls&gt; · MV3 Least Privilege
                  </span>
                </div>

                <ul className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {policy.allowedHostPermissions.map((host) => (
                    <li
                      key={host}
                      className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5 dark:border-emerald-800 dark:bg-slate-900"
                    >
                      <CheckCircle2
                        className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                        aria-hidden="true"
                      />
                      <code
                        dir="ltr"
                        className="min-w-0 truncate font-mono text-xs font-bold text-slate-900 dark:text-emerald-100"
                      >
                        {host}
                      </code>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Track-1 Official Excel / CSV / PDF Instant Fallback Guide */}
              <section
                aria-labelledby="track1-fallback-heading"
                data-testid="companion-track1-fallback-card"
                className="rounded-3xl border border-[#C8A24B]/55 bg-gradient-to-l from-[#FFFDF7] to-white p-5 shadow-xs dark:border-[#C8A24B]/40 dark:from-amber-950/25 dark:to-slate-900"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#063330] text-[#F3DFA2]">
                    <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="inline-flex rounded-full bg-[#063330] px-2.5 py-0.5 text-[10px] font-black text-[#F3DFA2]">
                      المسار الأول (Track-1) · استمرارية العمل ١٠٠٪
                    </span>
                    <h2
                      id="track1-fallback-heading"
                      className="mt-2 text-base font-black text-slate-900 dark:text-white"
                    >
                      البديل الفوري عبر التصدير الرسمي (ملفات Excel و CSV و PDF)
                    </h2>
                    <p className="mt-1.5 text-xs leading-6 text-slate-700 dark:text-slate-300">
                      {policy.track1OfficialExportFallbackAr}
                    </p>

                    <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                        <p className="text-xs font-black text-[#063330] dark:text-[#F3DFA2]">
                          {fmtText("1. تقارير نور (Excel / PDF)", numeralMode)}
                        </p>
                        <p className="mt-1 text-[11px] leading-5 text-slate-600 dark:text-slate-400">
                          صدّر كشف الدرجات أو الغياب من نور بصيغة Excel ثم ارفعه مباشرة في تحليل
                          الدرجات دون أي إضافة.
                        </p>
                        <Link
                          href="/grade-analysis"
                          className="mt-2 inline-flex items-center gap-1 text-[11px] font-black text-[#0D5C46] hover:underline dark:text-[#F3DFA2]"
                        >
                          فتح تحليل الدرجات
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </div>

                      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                        <p className="text-xs font-black text-[#063330] dark:text-[#F3DFA2]">
                          {fmtText("2. غياب حضوري والانتظار (CSV)", numeralMode)}
                        </p>
                        <p className="mt-1 text-[11px] leading-5 text-slate-600 dark:text-slate-400">
                          ارفع ملف الحضور اليومي مباشرة في منظومة الجداول والانتظار لتوزيع الحصص
                          تلقائياً.
                        </p>
                        <Link
                          href="/support/timing"
                          className="mt-2 inline-flex items-center gap-1 text-[11px] font-black text-[#0D5C46] hover:underline dark:text-[#F3DFA2]"
                        >
                          فتح منظومة الجداول والانتظار
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </div>

                      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                        <p className="text-xs font-black text-[#063330] dark:text-[#F3DFA2]">
                          {fmtText("3. الشواهد المطموسة (PDF / PNG)", numeralMode)}
                        </p>
                        <p className="mt-1 text-[11px] leading-5 text-slate-600 dark:text-slate-400">
                          ارفع لقطات الشواهد المطموسة يدوياً أو تقارير PDF مباشرة إلى مكتبة الشواهد
                          للاعتماد والمراجعة.
                        </p>
                        <Link
                          href="/evidence"
                          className="mt-2 inline-flex items-center gap-1 text-[11px] font-black text-[#0D5C46] hover:underline dark:text-[#F3DFA2]"
                        >
                          فتح مكتبة الشواهد
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* ══════════════════ TAB 4: Installation Guide (Chrome / Edge / Orion iOS) ══════════════════ */}
          {activeTab === "install" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Desktop Chrome & Edge Guide */}
                <section
                  aria-labelledby="install-desktop-heading"
                  data-testid="companion-install-desktop-card"
                  className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2]">
                      <Chrome className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <span className="text-[11px] font-extrabold text-[#0D5C46] dark:text-[#F3DFA2]">
                        سطح المكتب (Windows / macOS)
                      </span>
                      <h2
                        id="install-desktop-heading"
                        className="text-base font-black text-slate-900 dark:text-white"
                      >
                        تثبيت الإضافة على Google Chrome و Microsoft Edge
                      </h2>
                    </div>
                  </div>

                  <ol className="mt-4 space-y-3 text-xs leading-6 text-slate-700 dark:text-slate-300">
                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0D5C46] text-[11px] font-black text-white">
                        {fmtNum(1, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          افتح صفحة الإضافات في المتصفح
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          اكتب <code dir="ltr" className="font-mono font-bold">chrome://extensions</code>{" "}
                          في Chrome أو{" "}
                          <code dir="ltr" className="font-mono font-bold">edge://extensions</code>{" "}
                          في Edge ثم فعّل «وضع المطوّر» (Developer Mode) عند التثبيت المحلي.
                        </p>
                      </div>
                    </li>

                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0D5C46] text-[11px] font-black text-white">
                        {fmtNum(2, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          حمّل مجلد حزمة إضافة سيرس المرافقة
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          اختر «تحميل إضافة غير محزّمة» (Load unpacked) وحدد المجلد{" "}
                          <code
                            dir="ltr"
                            className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono font-bold text-slate-900 dark:bg-slate-800 dark:text-emerald-200"
                          >
                            extensions/sers-companion
                          </code>
                          .
                        </p>
                      </div>
                    </li>

                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0D5C46] text-[11px] font-black text-white">
                        {fmtNum(3, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          ثبّت أيقونة الإضافة وافتح اللوحة الجانبية (Side Panel)
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          انقر على أيقونة «جسر سيرس المرافق» في شريط المتصفح لفتح اللوحة الجانبية
                          العربية RTL بجانب بوابات نور أو مدرستي أو حضوري أو فارس.
                        </p>
                      </div>
                    </li>

                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0D5C46] text-[11px] font-black text-white">
                        {fmtNum(4, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          الصق رمز الربط الآمن (`sers_cmp_...`) مرة واحدة
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          أصدر رمزاً من تبويب «الربط والرموز الآمنة»، الصقه في اللوحة الجانبية، ثم
                          اضغط «اختبار الاتصال» لتأكيد التشفير والربط الفوري.
                        </p>
                      </div>
                    </li>
                  </ol>
                </section>

                {/* iPhone / iPad via Orion iOS Browser Guide */}
                <section
                  aria-labelledby="install-orion-heading"
                  data-testid="companion-install-orion-card"
                  className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#063330] text-[#F3DFA2]">
                      <Smartphone className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <span className="text-[11px] font-extrabold text-[#0D5C46] dark:text-[#F3DFA2]">
                        الأجهزة المحمولة (iPhone / iPad)
                      </span>
                      <h2
                        id="install-orion-heading"
                        className="text-base font-black text-slate-900 dark:text-white"
                      >
                        التشغيل على الآيفون والآيباد عبر متصفح Orion iOS
                      </h2>
                    </div>
                  </div>

                  <ol className="mt-4 space-y-3 text-xs leading-6 text-slate-700 dark:text-slate-300">
                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#063330] text-[11px] font-black text-[#F3DFA2]">
                        {fmtNum(1, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          ثبّت متصفح Orion Browser من App Store
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          يدعم متصفح Orion على iOS و iPadOS تشغيل إضافات Chrome MV3 بنفس الكفاءة
                          مع الحفاظ على عزل بيانات المتصفح.
                        </p>
                      </div>
                    </li>

                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#063330] text-[11px] font-black text-[#F3DFA2]">
                        {fmtNum(2, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          فعّل دعم إضافات Chrome من إعدادات Orion
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          انتقل إلى «الإعدادات ← الإضافات (Extensions) ← تفعيل إضافات Chrome» ثم
                          ثبّت حزمة SERS Companion.
                        </p>
                      </div>
                    </li>

                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#063330] text-[11px] font-black text-[#F3DFA2]">
                        {fmtNum(3, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          أصدر رمز ربط مخصص لـ Orion iOS
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          من التبويب الأول اختر المتصفح «Orion iOS (آيفون / آيباد)» وأصدر رمزاً
                          مستقلاً يسهل تمييزه وإلغاؤه عند الحاجة.
                        </p>
                      </div>
                    </li>

                    <li className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#063330] text-[11px] font-black text-[#F3DFA2]">
                        {fmtNum(4, numeralMode)}
                      </span>
                      <div>
                        <p className="font-black text-slate-900 dark:text-white">
                          تصفّح البوابات واضغط «التقاط شاهد مطموس»
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          افتح مدرستي أو نور داخل Orion واستخدم قائمة الإضافة لإرسال الشواهد
                          المطموسة محلياً مباشرة إلى مكتبة الشواهد.
                        </p>
                      </div>
                    </li>
                  </ol>
                </section>
              </div>

              {/* Privacy & PDPL Legal Links Card */}
              <section
                aria-labelledby="companion-legal-heading"
                className="rounded-3xl border border-emerald-200 bg-emerald-50/60 p-5 shadow-xs dark:border-emerald-800/70 dark:bg-emerald-950/30"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46] text-white">
                      <BookOpen className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h2
                        id="companion-legal-heading"
                        className="text-sm font-black text-slate-900 dark:text-white"
                      >
                        وثائق الخصوصية وحماية البيانات الشخصية (PDPL)
                      </h2>
                      <p className="mt-1 text-xs leading-6 text-slate-700 dark:text-slate-300">
                        اطّلع على التزامات منصة سيرس بعدم جمع كلمات المرور الوزارية وطمس بيانات
                        الطلاب محلياً قبل أي إرسال سحابي.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                    <Link
                      href="/legal/privacy"
                      data-testid="companion-link-legal-privacy"
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white transition hover:bg-[#094736]"
                    >
                      <ShieldCheck className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                      سياسة الخصوصية (PDPL)
                    </Link>
                    <Link
                      href="/account/privacy"
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#0D5C46] bg-white px-4 text-xs font-black text-[#063330] transition hover:bg-emerald-50 dark:border-emerald-600 dark:bg-slate-900 dark:text-emerald-200"
                    >
                      <Layers className="h-4 w-4" aria-hidden="true" />
                      مركز حقوق بياناتي
                    </Link>
                    <Link
                      href="/legal/dpa"
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      اتفاقية معالجة البيانات للمدارس
                    </Link>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Accessible Confirmation Dialog for Revoke All Devices (Zero window.confirm) */}
      <AlertDialog open={confirmRevokeAllOpen} onOpenChange={setConfirmRevokeAllOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>تأكيد إلغاء جميع الأجهزة المربوطة</AlertDialogTitle>
            <AlertDialogDescription>
              {fmtText(
                `سيتم إيقاف جميع الرموز النشطة فوراً (${activeTokens.length} جهاز) ولن تتمكن أي إضافة متصفح من المزامنة أو التقاط الشواهد حتى تُصدر رمزاً جديداً.`,
                numeralMode,
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <AlertDialogAction
              data-testid="confirm-revoke-all-action"
              onClick={() => revokeAllMut.mutate()}
              className="bg-rose-700 text-white hover:bg-rose-800"
            >
              نعم، إلغاء جميع الأجهزة فوراً
            </AlertDialogAction>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

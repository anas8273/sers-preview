/**
 * SERS v8.2-S14 — Tab 6: مفتاح Gemini (BYOG) والتخزين السيادي S3 وطابور PDF
 *
 * Strictly typed against `trpc.platformInfra.*`:
 * - Sovereign S3 (`O006`) live driver/region/residency telemetry (never secrets)
 * - Anti-OOM Bounded PDF Queue live telemetry (`maxConcurrent`, `maxQueueSize`, heap/RSS)
 * - Encrypted Gemini BYOG Vault (`user` or active org-admin `organization` scope):
 *   stores AES-256-GCM ciphertext server-side, displays masked `keyLast4Mask` ONLY,
 *   and provides accessible inline revoke confirmation (zero `window.confirm`).
 */
import { useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";

export interface PlatformStorageStatusView {
  driver: "sovereign_s3" | "local_disk";
  region: string;
  endpointHost: string;
  bucketConfigured: boolean;
  residencyLabelAr: string;
  encryptionStandard: string;
  fallbackReasonAr: string | null;
}

export interface PlatformPdfQueueStatsView {
  active: number;
  pending: number;
  completed: number;
  rejected: number;
  timedOut: number;
  maxConcurrent: number;
  maxQueueSize: number;
  timeoutMs: number;
  heapUsedMb: number;
  rssMb: number;
  healthStatus: "healthy" | "busy" | "overloaded";
}

export interface PlatformByogStatusView {
  configured: boolean;
  isActive: boolean;
  scopeType: "user" | "organization";
  organizationId: number | null;
  provider: "gemini";
  keyLast4Mask: string | null;
  label: string | null;
  keyVersion: number | null;
  updatedAt: string | null;
  revokedAt: string | null;
  canManageOrgScope: boolean;
}

export interface PlatformInfraByogTabProps {
  numeralMode: NumeralMode;
  activeOrgId?: number;
  activeOrgName: string;
  scopeType: "user" | "organization";
  onScopeTypeChange: (scope: "user" | "organization") => void;
  storageStatus: PlatformStorageStatusView | null;
  pdfQueueStats: PlatformPdfQueueStatsView | null;
  byogStatus: PlatformByogStatusView | null;
  isLoadingStatus?: boolean;
  isSavingKey?: boolean;
  isRevokingKey?: boolean;
  errorMessage?: string | null;
  onSaveByogKey: (payload: {
    scopeType: "user" | "organization";
    organizationId?: number;
    apiKey: string;
    label?: string;
  }) => Promise<void> | void;
  onRevokeByogKey: (payload: {
    scopeType: "user" | "organization";
    organizationId?: number;
  }) => Promise<void> | void;
  onRefreshTelemetry: () => void;
}

function fmt(val: string | number, mode: NumeralMode): string {
  return formatNumeralString(String(val), mode);
}

const HEALTH_BADGE_MAP: Record<
  PlatformPdfQueueStatsView["healthStatus"],
  { labelAr: string; cls: string }
> = {
  healthy: {
    labelAr: "مستقر وآمن ضد نفاد الذاكرة",
    cls: "border-emerald-300 bg-emerald-50 text-[#0D5C46] dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-200",
  },
  busy: {
    labelAr: "قيد المعالجة النشطة",
    cls: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-200",
  },
  overloaded: {
    labelAr: "حماية الضغط الخلفي مفعّلة (Backpressure)",
    cls: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/60 dark:text-rose-200",
  },
};

export function PlatformInfraByogTab({
  numeralMode,
  activeOrgId,
  activeOrgName,
  scopeType,
  onScopeTypeChange,
  storageStatus,
  pdfQueueStats,
  byogStatus,
  isLoadingStatus = false,
  isSavingKey = false,
  isRevokingKey = false,
  errorMessage,
  onSaveByogKey,
  onRevokeByogKey,
  onRefreshTelemetry,
}: PlatformInfraByogTabProps) {
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [labelInput, setLabelInput] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const canManageOrg = byogStatus?.canManageOrgScope ?? Boolean(activeOrgId);
  const effectiveOrgScope = scopeType === "organization" && Boolean(activeOrgId);

  const handleSubmitKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (trimmed.length < 10) return;
    await onSaveByogKey({
      scopeType: effectiveOrgScope ? "organization" : "user",
      organizationId: effectiveOrgScope ? activeOrgId : undefined,
      apiKey: trimmed,
      label: labelInput.trim() || undefined,
    });
    setApiKeyInput("");
    setLabelInput("");
    setConfirmRevoke(false);
  };

  const handleConfirmRevoke = async () => {
    await onRevokeByogKey({
      scopeType: effectiveOrgScope ? "organization" : "user",
      organizationId: effectiveOrgScope ? activeOrgId : undefined,
    });
    setConfirmRevoke(false);
  };

  const healthMeta = pdfQueueStats
    ? HEALTH_BADGE_MAP[pdfQueueStats.healthStatus]
    : HEALTH_BADGE_MAP.healthy;

  return (
    <section
      data-testid="sers-play-tab-infra-byog"
      aria-label="مفتاح Gemini والتخزين السيادي S3 وطابور PDF"
      className="space-y-5"
    >
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-bold text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Encrypted BYOG Gemini Vault */}
      <article className="rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs dark:border-[#C8A24B]/30 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46]/10 text-[#0D5C46] dark:bg-emerald-900/50 dark:text-[#F3DFA2]">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-950 dark:text-slate-50">
                خزنة مفتاح Gemini الخاص (BYOG — مشفّر AES-256-GCM)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                يُحفظ المفتاح مشفّرًا على الخادم ولا يُعاد عرضه كنص صريح أبدًا؛ يظهر القناع النهائي فقط.
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="نطاق مفتاح Gemini"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800"
          >
            <button
              type="button"
              data-testid="byog-scope-user"
              aria-pressed={scopeType === "user"}
              onClick={() => {
                onScopeTypeChange("user");
                setConfirmRevoke(false);
              }}
              className={`min-h-9 rounded-lg px-3 text-xs font-black transition ${
                scopeType === "user"
                  ? "bg-[#0D5C46] text-white"
                  : "text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              حسابي الشخصي
            </button>
            <button
              type="button"
              data-testid="byog-scope-organization"
              aria-pressed={scopeType === "organization"}
              disabled={!activeOrgId}
              onClick={() => {
                onScopeTypeChange("organization");
                setConfirmRevoke(false);
              }}
              className={`min-h-9 rounded-lg px-3 text-xs font-black transition disabled:opacity-50 ${
                scopeType === "organization"
                  ? "bg-[#0D5C46] text-white"
                  : "text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              مدرسة {activeOrgName}
            </button>
          </div>
        </div>

        {/* Current Masked Status */}
        <div className="mt-4 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 dark:border-slate-700 dark:bg-slate-800/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  الحالة الحالية:
                </span>
                {byogStatus?.configured && byogStatus.isActive ? (
                  <span
                    data-testid="byog-active-badge"
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    مفعّل ومشفّر
                  </span>
                ) : (
                  <span
                    data-testid="byog-unconfigured-badge"
                    className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
                  >
                    غير مهيّأ (يستخدم المسار الافتراضي للمنصة)
                  </span>
                )}
              </div>

              {byogStatus?.keyLast4Mask && (
                <p
                  data-testid="byog-masked-key"
                  className="text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  قناع المفتاح المحفوظ:{" "}
                  <span
                    dir="ltr"
                    className="inline-block rounded-lg bg-slate-900 px-2 py-0.5 font-mono text-xs text-[#F3DFA2]"
                  >
                    {byogStatus.keyLast4Mask}
                  </span>
                  {byogStatus.label ? ` — ${byogStatus.label}` : ""}
                </p>
              )}
            </div>

            {byogStatus?.configured && byogStatus.isActive && (
              <div className="flex flex-wrap items-center gap-2">
                {!confirmRevoke ? (
                  <button
                    type="button"
                    data-testid="byog-revoke-trigger"
                    disabled={isRevokingKey}
                    onClick={() => setConfirmRevoke(true)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 text-xs font-black text-rose-700 transition hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    إلغاء وتدوير المفتاح
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 dark:border-rose-800 dark:bg-rose-950/60">
                    <span className="text-xs font-bold text-rose-900 dark:text-rose-200">
                      تأكيد إبطال المفتاح؟
                    </span>
                    <button
                      type="button"
                      data-testid="byog-revoke-confirm"
                      disabled={isRevokingKey}
                      onClick={() => void handleConfirmRevoke()}
                      className="min-h-9 rounded-lg bg-rose-700 px-3 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      {isRevokingKey ? "جارٍ الإبطال..." : "نعم، إبطال الآن"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(false)}
                      className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                    >
                      تراجع
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Save / Rotate Key Form */}
        {scopeType === "organization" && !canManageOrg ? (
          <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
            تعديل مفتاح المدرسة محصور بمدير المدرسة أو المشرف النشط؛ يمكنك حفظ مفتاحك الشخصي من نطاق «حسابي الشخصي».
          </p>
        ) : (
          <form onSubmit={(e) => void handleSubmitKey(e)} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="block space-y-1 md:col-span-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                مفتاح Google Gemini API (يُشفّر فورًا ولا يُخزّن كنص صريح)
              </span>
              <input
                type="password"
                dir="ltr"
                autoComplete="off"
                data-testid="byog-api-key-input"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="AIzaSy..."
                required
                minLength={10}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#C8A24B]/40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                تسمية اختيارية للمفتاح
              </span>
              <input
                type="text"
                data-testid="byog-label-input"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="مثال: مفتاح القسم العلمي 1448"
                maxLength={120}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#C8A24B]/40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-3">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                <ShieldCheck className="h-4 w-4 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                حماية HKDF + AES-256-GCM مع سجل تدقيق آمن وعدم إرجاع النص الصريح أبدًا.
              </p>
              <button
                type="submit"
                data-testid="byog-save-submit"
                disabled={isSavingKey || apiKeyInput.trim().length < 10}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isSavingKey ? "جارٍ التشفير والحفظ..." : "حفظ المفتاح مشفّرًا"}
              </button>
            </div>
          </form>
        )}
      </article>

      {/* Sovereign S3 (O006) + Bounded Anti-OOM PDF Queue Telemetry */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Sovereign S3 Status Card */}
        <article
          data-testid="sovereign-s3-telemetry-card"
          className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
              <h3 className="text-sm font-black text-slate-950 dark:text-slate-50">
                التخزين السيادي السعودي S3 (O006)
              </h3>
            </div>
            <button
              type="button"
              onClick={onRefreshTelemetry}
              disabled={isLoadingStatus}
              aria-label="تحديث قياسات البنية التحتية"
              className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoadingStatus ? "animate-spin" : ""}`} aria-hidden="true" />
              تحديث
            </button>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">المحرك النشط</dt>
              <dd className="mt-1 font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                {storageStatus?.driver === "sovereign_s3"
                  ? "تخزين سحابي سيادي S3"
                  : "تخزين محلي خاص آمن (Fallback)"}
              </dd>
            </div>
            <div className="rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">المنطقة السيادية</dt>
              <dd dir="ltr" className="mt-1 font-mono font-black text-slate-900 dark:text-slate-100">
                {storageStatus?.region ?? "me-central2"}
              </dd>
            </div>
            <div className="col-span-2 rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">إقامة البيانات والتشفير</dt>
              <dd className="mt-1 font-bold text-slate-800 dark:text-slate-200">
                {storageStatus?.residencyLabelAr ?? "المملكة العربية السعودية — الدمام (me-central2)"} ·{" "}
                {storageStatus?.encryptionStandard ?? "SigV4 + SHA-256"}
              </dd>
              {storageStatus?.endpointHost && (
                <p dir="ltr" className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {storageStatus.endpointHost}
                </p>
              )}
              {storageStatus?.fallbackReasonAr && (
                <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                  {storageStatus.fallbackReasonAr}
                </p>
              )}
            </div>
          </dl>
        </article>

        {/* Bounded Anti-OOM PDF Queue Card */}
        <article
          data-testid="pdf-queue-telemetry-card"
          className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
              <h3 className="text-sm font-black text-slate-950 dark:text-slate-50">
                طابور توليد PDF المضاد لنفاد الذاكرة (Anti-OOM)
              </h3>
            </div>
            <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-black ${healthMeta.cls}`}>
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              {healthMeta.labelAr}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">المهام النشطة</p>
              <p className="mt-1 text-base font-black text-[#0D5C46] tabular-nums dark:text-[#F3DFA2]">
                {fmt(pdfQueueStats?.active ?? 0, numeralMode)} / {fmt(pdfQueueStats?.maxConcurrent ?? 2, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">قيد الانتظار</p>
              <p className="mt-1 text-base font-black text-slate-900 tabular-nums dark:text-slate-100">
                {fmt(pdfQueueStats?.pending ?? 0, numeralMode)} / {fmt(pdfQueueStats?.maxQueueSize ?? 24, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">مكتملة</p>
              <p className="mt-1 text-base font-black text-emerald-700 tabular-nums dark:text-emerald-300">
                {fmt(pdfQueueStats?.completed ?? 0, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8FAF9] p-3 dark:bg-slate-800/80">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">الذاكرة (Heap / RSS)</p>
              <p className="mt-1 text-sm font-black text-slate-900 tabular-nums dark:text-slate-100">
                {fmt(pdfQueueStats?.heapUsedMb ?? 0, numeralMode)} / {fmt(pdfQueueStats?.rssMb ?? 0, numeralMode)} MB
              </p>
            </div>
          </div>

          <p className="mt-3 text-[11px] leading-5 text-slate-600 dark:text-slate-300">
            {fmt(
              `مهلة المهمة الواحدة: ${Math.round((pdfQueueStats?.timeoutMs ?? 25000) / 1000)} ثانية · مرفوضة بالضغط الخلفي: ${pdfQueueStats?.rejected ?? 0} · منتهية المهلة: ${pdfQueueStats?.timedOut ?? 0}.`,
              numeralMode,
            )}
          </p>
        </article>
      </div>
    </section>
  );
}

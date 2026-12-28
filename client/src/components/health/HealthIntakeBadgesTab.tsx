/**
 * Tab 2 — حملة الـ 16 حالة QR والشارات
 * - Create QR campaign (16-condition intake OR vaccination consent)
 * - Download printable QR poster PDF, copy/open parent QR link
 * - View strictly non-diagnostic safety badges (explicitly ZERO diagnosis!)
 * - Authorized clinical vault section with PDPL audit warning & inline confirmation reveal
 */
import { useState } from "react";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileDown,
  Lock,
  Plus,
  QrCode,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CANONICAL_HEALTH_CONDITIONS_BY_ID,
  NON_DIAGNOSTIC_BADGE_ALLOWLIST,
  sanitizeNonDiagnosticGuidanceAr,
  type HealthQrCampaignType,
} from "@shared/school-health-contracts";
import {
  HEALTH_SEVERITY_LABELS_AR,
  PE_EXEMPTION_LEVEL_LABELS_AR,
  SAFETY_BADGE_CATEGORY_LABELS_AR,
  buildPublicHealthQrUrl,
  formatHealthCount,
  formatHealthDateAr,
  formatHealthNumber,
  formatHealthText,
} from "./health-formatters";
import type {
  ClinicalCaseView,
  HealthQrCampaignView,
  RevealedIdentityView,
  SafetyBadgeView,
} from "./health-ui-types";

export interface HealthIntakeBadgesTabProps {
  campaigns: HealthQrCampaignView[];
  safetyBadges: SafetyBadgeView[];
  clinicalCases: ClinicalCaseView[];
  canAccessClinicalVault: boolean;
  revealedIdentities: Record<number, RevealedIdentityView>;
  numeralMode: NumeralMode;
  isCreatingCampaign?: boolean;
  downloadingPosterCampaignId?: number | null;
  revealingAliasId?: number | null;
  onCreateCampaign: (input: {
    title: string;
    campaignType: HealthQrCampaignType;
    expiresInDays: number;
  }) => Promise<void> | void;
  onDownloadQrPosterPdf: (campaignId: number) => Promise<void> | void;
  onCopyLink: (url: string) => void;
  onRevealIdentity: (studentAliasId: number, reasonAr: string) => Promise<void> | void;
}

export function HealthIntakeBadgesTab({
  campaigns,
  safetyBadges,
  clinicalCases,
  canAccessClinicalVault,
  revealedIdentities,
  numeralMode,
  isCreatingCampaign = false,
  downloadingPosterCampaignId = null,
  revealingAliasId = null,
  onCreateCampaign,
  onDownloadQrPosterPdf,
  onCopyLink,
  onRevealIdentity,
}: HealthIntakeBadgesTabProps) {
  const [title, setTitle] = useState("حملة حصر الحالات الصحية الـ 16 — العام الدراسي 1448هـ");
  const [campaignType, setCampaignType] = useState<HealthQrCampaignType>("intake_16_conditions");
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [pendingRevealAliasId, setPendingRevealAliasId] = useState<number | null>(null);
  const [revealReason, setRevealReason] = useState("تواصل طارئ مع ولي الأمر وفق بروتوكول العيادة");

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await onCreateCampaign({
      title: title.trim(),
      campaignType,
      expiresInDays,
    });
  }

  return (
    <div className="space-y-6" data-testid="health-intake-badges-tab">
      {/* Create QR Campaign Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-base font-black text-slate-950">
              إنشاء حملة رمز QR لأولياء الأمور (استمارة دقيقتين بلا تسجيل دخول)
            </h2>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-900">
            تشفير AES-256-GCM تلقائي
          </span>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <label className="text-xs font-bold text-slate-700 md:col-span-6">
            عنوان الحملة
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
          <label className="text-xs font-bold text-slate-700 md:col-span-3">
            نوع الاستمارة
            <select
              value={campaignType}
              onChange={(e) => setCampaignType(e.target.value as HealthQrCampaignType)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            >
              <option value="intake_16_conditions">حصر الـ 16 حالة صحية</option>
              <option value="vaccination_consent">موافقة التطعيم المدرسي</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700 md:col-span-3">
            مدة صلاحية الرابط (بالأيام)
            <input
              type="number"
              min={1}
              max={365}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Math.max(1, Math.min(365, Number(e.target.value) || 30)))}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs text-slate-600">
              يُحفظ اسم الطالب ورقم جوال ولي الأمر مشفّرًا داخل الخزنة الصحية فقط، وتصدر للمعلمين شارات سلامة غير تشخيصية.
            </p>
            <button
              type="submit"
              disabled={isCreatingCampaign}
              data-testid="create-qr-campaign-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreatingCampaign ? "جارٍ توليد الحملة..." : "توليد رابط وملصق QR"}
            </button>
          </div>
        </form>

        {/* Active Campaigns List */}
        <div className="mt-5 space-y-3" data-testid="qr-campaigns-list">
          {campaigns.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600">
              لا توجد حملات QR نشطة بعد. أنشئ حملة جديدة لتوزيعها على أولياء الأمور عبر واتساب أو بوابة المدرسة.
            </p>
          ) : (
            campaigns.map((camp) => {
              const publicUrl = buildPublicHealthQrUrl(camp.campaignType, camp.publicToken);
              return (
                <div
                  key={camp.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-slate-950">
                        {formatHealthText(camp.title, numeralMode)}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          camp.campaignType === "intake_16_conditions"
                            ? "bg-emerald-100 text-emerald-900"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {camp.campaignType === "intake_16_conditions"
                          ? "حصر 16 حالة"
                          : "موافقة تطعيم"}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          camp.isActive ? "bg-teal-100 text-teal-900" : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {camp.isActive ? "نشط" : "مغلق"}
                      </span>
                    </div>
                    <p className="truncate font-mono text-xs text-slate-600" dir="ltr">
                      {publicUrl}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      تاريخ الإنشاء: {formatHealthDateAr(camp.createdAt, numeralMode)}
                      {camp.expiresAt
                        ? ` · ينتهي في: ${formatHealthDateAr(camp.expiresAt, numeralMode)}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                    <button
                      type="button"
                      onClick={() => onCopyLink(publicUrl)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      نسخ الرابط
                    </button>
                    <a
                      href={publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      فتح نموذج ولي الأمر
                    </a>
                    <button
                      type="button"
                      disabled={downloadingPosterCampaignId === camp.id}
                      onClick={() => void onDownloadQrPosterPdf(camp.id)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#C8A24B] px-3.5 text-xs font-black text-slate-950 transition hover:bg-[#D4B05D] disabled:opacity-60"
                    >
                      <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                      {downloadingPosterCampaignId === camp.id
                        ? "جارٍ التوليد..."
                        : "ملصق QR للطباعة PDF"}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Non-Diagnostic Safety Badges Table (Strictly ZERO Diagnosis!) */}
      <section
        className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs"
        data-testid="non-diagnostic-safety-badges-section"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                شارات السلامة الوقائية للمعلمين والتربية البدنية (خالية تمامًا من التشخيص الطبي)
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              يخضع كل نص هنا لمرشّح PDPL الصارم لمنع ظهور أي اسم مرض أو تشخيص طبي في واجهات المعلمين والبدنية.
            </p>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
            {formatHealthCount(safetyBadges.length, "badge", numeralMode)}
          </span>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-right text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="px-3 py-2.5 font-black">الرمز الطلابي</th>
                <th className="px-3 py-2.5 font-black">الصف / الشعبة</th>
                <th className="px-3 py-2.5 font-black">فئة الشارة الوقائية</th>
                <th className="px-3 py-2.5 font-black">الإعفاء البدني</th>
                <th className="px-3 py-2.5 font-black">التوجيه الوقائي الآمن (بدون تشخيص)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {safetyBadges.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    لا توجد شارات سلامة وقائية مفعّلة حاليًا.
                  </td>
                </tr>
              ) : (
                safetyBadges.map((badge) => {
                  const allowlisted = NON_DIAGNOSTIC_BADGE_ALLOWLIST[badge.badgeCategory];
                  const safeGuidance = sanitizeNonDiagnosticGuidanceAr(
                    badge.safeActionGuidanceAr,
                    badge.badgeCategory,
                  );
                  return (
                    <tr key={badge.id} className="hover:bg-emerald-50/30">
                      <td className="px-3 py-3 font-mono font-black text-[#0D5C46]">
                        {badge.studentAliasCode}
                      </td>
                      <td className="px-3 py-3 font-semibold text-slate-800">
                        {badge.grade} — {badge.section}
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-bold text-emerald-900">
                          {SAFETY_BADGE_CATEGORY_LABELS_AR[badge.badgeCategory] ??
                            allowlisted.badgeLabelAr}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${
                            badge.peExemptionLevel === "full_exemption"
                              ? "bg-rose-100 text-rose-900"
                              : badge.peExemptionLevel === "modified"
                                ? "bg-amber-100 text-amber-900"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {PE_EXEMPTION_LEVEL_LABELS_AR[badge.peExemptionLevel]}
                        </span>
                      </td>
                      <td className="px-3 py-3 leading-6 text-slate-700">
                        {formatHealthText(safeGuidance, numeralMode)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Authorized Clinical Vault Section (PDPL Audit Warning) */}
      <section
        className="rounded-2xl border border-amber-300 bg-[#FFFDF8] p-5 shadow-xs"
        data-testid="authorized-clinical-vault-section"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 min-w-0">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-base font-black text-amber-950">
                الخزنة السريرية المصرح بها فقط (الموجه الصحي / إدارة المدرسة)
              </h2>
              <p className="mt-0.5 text-xs leading-6 text-amber-900">
                تحذير PDPL إلزامي: أي عملية كشف لهوية طالب من الخزنة المشفّرة تُسجّل فورًا وبشكل غير قابل للحذف في سجل التدقيق الأمني مع السبب وهوية المستخدم.
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-xs font-black text-amber-950">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            {canAccessClinicalVault ? "صلاحية سريرية مفعّلة" : "وصول مقيد بالمصرح لهم"}
          </span>
        </div>

        {!canAccessClinicalVault ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-white p-4 text-xs font-semibold text-amber-950">
            حسابك الحالي يطّلع على شارات السلامة الوقائية غير التشخيصية فقط. لعرض التفاصيل السريرية أو كشف الهوية الطارئ يلزم تكليف موجه صحي أو إدارة مدرسة ساري المفعول.
          </div>
        ) : clinicalCases.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-amber-200 bg-white p-4 text-center text-xs text-slate-600">
            لا توجد حالات سريرية مسجلة في الخزنة حتى الآن.
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {clinicalCases.map((item) => {
              const revealed = revealedIdentities[item.studentAliasId];
              const isConfirming = pendingRevealAliasId === item.studentAliasId;
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-amber-200 bg-white p-4 space-y-3"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-black text-[#0D5C46]">
                          {item.studentAliasCode}
                        </span>
                        <span className="text-xs font-semibold text-slate-600">
                          {item.grade} — {item.section}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            item.severity === "critical"
                              ? "bg-rose-100 text-rose-900"
                              : item.severity === "high"
                                ? "bg-amber-100 text-amber-900"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          الخطورة: {HEALTH_SEVERITY_LABELS_AR[item.severity]}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {item.conditionCodes.map((code) => (
                          <span
                            key={code}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-slate-800"
                          >
                            {code}: {CANONICAL_HEALTH_CONDITIONS_BY_ID[code]?.nameAr ?? code}
                          </span>
                        ))}
                      </div>
                      {item.emergencyProtocolText && (
                        <p className="text-xs leading-6 text-slate-700">
                          <span className="font-bold text-slate-900">بروتوكول الطوارئ: </span>
                          {item.emergencyProtocolText}
                        </p>
                      )}
                      {item.hasMedicationAtSchool && item.medicationName && (
                        <p className="text-xs text-emerald-900">
                          <span className="font-bold">دواء محفوظ بالعيادة: </span>
                          {item.medicationName}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0">
                      {!revealed && !isConfirming && (
                        <button
                          type="button"
                          data-testid={`reveal-vault-btn-${item.studentAliasId}`}
                          onClick={() => setPendingRevealAliasId(item.studentAliasId)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-amber-400 bg-amber-50 px-3.5 text-xs font-black text-amber-950 transition hover:bg-amber-100"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          كشف الهوية من الخزنة (مسجّل تدقيقيًا)
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline PDPL Audit Confirmation Box */}
                  {isConfirming && !revealed && (
                    <div
                      role="region"
                      aria-label="تأكيد كشف الهوية من الخزنة المشفّرة"
                      className="rounded-xl border border-rose-300 bg-rose-50/70 p-3.5 space-y-2.5"
                    >
                      <p className="text-xs font-black text-rose-950">
                        تأكيد PDPL: سيُوثَّق هذا الوصول في سجل التدقيق الأمني باسمك وتوقيتك.
                      </p>
                      <label className="block text-xs font-bold text-slate-800">
                        مبرر الكشف الطارئ
                        <input
                          type="text"
                          value={revealReason}
                          onChange={(e) => setRevealReason(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-rose-300 bg-white px-3 text-xs"
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={revealingAliasId === item.studentAliasId}
                          onClick={async () => {
                            await onRevealIdentity(
                              item.studentAliasId,
                              revealReason.trim() || "تواصل طارئ مع ولي الأمر",
                            );
                            setPendingRevealAliasId(null);
                          }}
                          className="inline-flex min-h-9 items-center rounded-lg bg-rose-700 px-3.5 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-60"
                        >
                          {revealingAliasId === item.studentAliasId
                            ? "جارٍ فك التشفير..."
                            : "تأكيد كشف الهوية وتسجيل التدقيق"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingRevealAliasId(null)}
                          className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Revealed Identity Box */}
                  {revealed && (
                    <div
                      data-testid={`revealed-identity-${item.studentAliasId}`}
                      className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-3.5 text-xs space-y-1"
                    >
                      <div className="flex items-center gap-1.5 font-black text-emerald-950">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        بيانات التواصل الطارئ (تم تسجيل التدقيق الأمني)
                      </div>
                      <p className="text-slate-900">
                        <span className="font-bold">الاسم: </span>
                        {revealed.studentFullName}
                      </p>
                      <p className="text-slate-900">
                        <span className="font-bold">جوال ولي الأمر: </span>
                        <span dir="ltr" className="font-mono font-bold">
                          {revealed.guardianPhone}
                        </span>
                      </p>
                      {revealed.guardianName && (
                        <p className="text-slate-800">
                          <span className="font-bold">ولي الأمر: </span>
                          {revealed.guardianName}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

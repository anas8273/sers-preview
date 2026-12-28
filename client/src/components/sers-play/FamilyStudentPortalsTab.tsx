/**
 * SERS v8.2-S14 — Tab 5: بوابات الأسرة والطالب (`/p/family` و `/p/student`)
 *
 * Allows school staff to issue, preview via UTF-8 QR, copy, and revoke zero-login
 * family and student portal links with strict Saudi PDPL zero-diagnosis assurance.
 */
import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  GraduationCap,
  HeartHandshake,
  Plus,
  QrCode,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  FAMILY_STUDENT_PORTAL_KINDS,
  FAMILY_STUDENT_PORTAL_KIND_LABELS_AR,
  PORTAL_PDPL_GUARD_BANNER_AR,
  buildFamilyOrStudentPortalPath,
  type FamilyStudentPortalKind,
} from "@shared/sers-play-contracts";
import { generateQRDataURL } from "@/lib/qr-utils";
import {
  buildAbsolutePublicUrl,
  formatS14Count,
  formatS14Number,
  formatS14Text,
} from "./sers-play-formatters";

export interface PortalStudentAliasOptionView {
  id: number;
  aliasCode: string;
  gradeAr: string;
  sectionAr: string;
}

export interface PortalTokenRecordView {
  id: number;
  token: string;
  publicPath: string;
  portalKind: FamilyStudentPortalKind;
  studentAliasId: number;
  studentAliasCode: string;
  labelAr: string | null;
  isRevoked: boolean;
  accessCount: number;
  expiresAtIso: string;
  createdAtIso: string;
}

export interface FamilyStudentPortalsTabProps {
  numeralMode: NumeralMode;
  activeOrgId?: number;
  tokens: readonly PortalTokenRecordView[];
  studentAliases: readonly PortalStudentAliasOptionView[];
  isCreating?: boolean;
  isRevokingId?: number | null;
  onCreateToken: (input: {
    portalKind: FamilyStudentPortalKind;
    studentAliasId: number;
    expiresInDays: number;
    labelAr?: string;
  }) => Promise<unknown> | void;
  onRevokeToken: (tokenId: number) => Promise<void> | void;
}

export function FamilyStudentPortalsTab({
  numeralMode,
  activeOrgId,
  tokens,
  studentAliases,
  isCreating = false,
  isRevokingId = null,
  onCreateToken,
  onRevokeToken,
}: FamilyStudentPortalsTabProps) {
  const [portalKind, setPortalKind] = useState<FamilyStudentPortalKind>("family");
  const [selectedAliasId, setSelectedAliasId] = useState<number>(studentAliases[0]?.id ?? 0);
  const [manualAliasId, setManualAliasId] = useState("");
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [labelAr, setLabelAr] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [previewQrTokenId, setPreviewQrTokenId] = useState<number | null>(null);

  const resolvedAliasId =
    selectedAliasId > 0
      ? selectedAliasId
      : studentAliases[0]?.id ?? (Number(manualAliasId) || 0);

  const previewRecord = useMemo(
    () => tokens.find((t) => t.id === previewQrTokenId) ?? tokens.find((t) => !t.isRevoked) ?? null,
    [tokens, previewQrTokenId],
  );

  const previewFullUrl = previewRecord
    ? buildAbsolutePublicUrl(
        previewRecord.publicPath ||
          buildFamilyOrStudentPortalPath(previewRecord.portalKind, previewRecord.token),
      )
    : "";

  const previewQrDataUrl = useMemo(() => {
    if (!previewFullUrl) return "";
    try {
      return generateQRDataURL(previewFullUrl, 5);
    } catch {
      return "";
    }
  }, [previewFullUrl]);

  const handleCopy = async (tokenId: number, fullUrl: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(tokenId);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || resolvedAliasId <= 0) return;
    await onCreateToken({
      portalKind,
      studentAliasId: resolvedAliasId,
      expiresInDays,
      labelAr: labelAr.trim() || undefined,
    });
    setLabelAr("");
  };

  return (
    <section
      data-testid="sers-play-tab-portals"
      aria-label="بوابات الأسرة والطالب عبر QR بدون تسجيل دخول"
      className="space-y-5"
    >
      {/* Prominent Saudi PDPL Zero-Diagnosis Assurance */}
      <aside
        data-testid="portals-pdpl-assurance"
        className="flex items-start gap-3 rounded-2xl border border-emerald-300/80 bg-emerald-50/90 p-4 text-xs leading-6 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-100"
      >
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
        <div>
          <p className="font-black text-[#0D5C46] dark:text-[#F3DFA2]">
            ضمان الخصوصية السعودي (PDPL — صفر تشخيص طبي)
          </p>
          <p className="mt-0.5">{PORTAL_PDPL_GUARD_BANNER_AR}</p>
        </div>
      </aside>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Issue Portal Link Form */}
        <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-700 dark:bg-slate-900">
          <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
            إصدار رابط QR جديد للأسرة أو الطالب
          </h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            روابط معزولة زمنيًا برمز طالب مجهول وبصلاحية قراءة فقط يمكن إبطالها في أي لحظة.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="نوع البوابة">
              {FAMILY_STUDENT_PORTAL_KINDS.map((kind) => {
                const active = portalKind === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    data-testid={`portal-kind-btn-${kind}`}
                    aria-pressed={active}
                    onClick={() => setPortalKind(kind)}
                    className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-black transition ${
                      active
                        ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    {kind === "family" ? (
                      <HeartHandshake className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                    ) : (
                      <GraduationCap className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                    )}
                    {FAMILY_STUDENT_PORTAL_KIND_LABELS_AR[kind]}
                  </button>
                );
              })}
            </div>

            {studentAliases.length > 0 ? (
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  رمز الطالب (مستعار وفق PDPL)
                </span>
                <select
                  data-testid="portal-student-alias-select"
                  value={resolvedAliasId}
                  onChange={(e) => setSelectedAliasId(Number(e.target.value) || 0)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                >
                  {studentAliases.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.aliasCode} — {s.gradeAr} ({s.sectionAr})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  معرّف رمز الطالب (`studentAliasId`)
                </span>
                <input
                  type="number"
                  min={1}
                  placeholder="أدخل معرّف رمز الطالب..."
                  value={manualAliasId}
                  onChange={(e) => setManualAliasId(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  مدة الصلاحية (أيام)
                </span>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={expiresInDays}
                  onChange={(e) =>
                    setExpiresInDays(Math.max(1, Math.min(180, Number(e.target.value) || 30)))
                  }
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  تسمية توضيحية (اختياري)
                </span>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="مثال: الفصل الثاني 1448"
                  value={labelAr}
                  onChange={(e) => setLabelAr(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
            </div>

            <button
              type="submit"
              data-testid="issue-portal-token-btn"
              disabled={!activeOrgId || resolvedAliasId <= 0 || isCreating}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreating ? "جارٍ الإصدار..." : "إصدار رابط QR للبوابة"}
            </button>
          </form>

          {/* QR Card for Selected Token */}
          {previewRecord && previewQrDataUrl && (
            <div className="mt-4 flex flex-col items-center rounded-2xl border border-[#C8A24B]/40 bg-[#FFFDF7] p-4 text-center dark:bg-slate-800">
              <img
                src={previewQrDataUrl}
                alt={`رمز QR لبوابة ${FAMILY_STUDENT_PORTAL_KIND_LABELS_AR[previewRecord.portalKind]}`}
                className="h-32 w-32 rounded-xl bg-white p-1.5"
              />
              <p className="mt-2 text-xs font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                {FAMILY_STUDENT_PORTAL_KIND_LABELS_AR[previewRecord.portalKind]} ·{" "}
                {previewRecord.studentAliasCode}
              </p>
              <p dir="ltr" className="mt-1 break-all font-mono text-[10px] text-slate-600 dark:text-slate-300">
                {previewFullUrl}
              </p>
            </div>
          )}
        </article>

        {/* Issued Tokens Table/List */}
        <article className="min-w-0 space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-950 dark:text-slate-50">
              الروابط الصادرة ({formatS14Count(tokens.length, "token", numeralMode)})
            </h3>
          </div>

          {tokens.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 p-5 text-center text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              لم تُصدر روابط بوابات بعد. استخدم النموذج لإصدار رابط آمن لولي الأمر أو الطالب.
            </p>
          ) : (
            <div className="space-y-2.5">
              {tokens.map((tok) => {
                const relPath =
                  tok.publicPath || buildFamilyOrStudentPortalPath(tok.portalKind, tok.token);
                const fullUrl = buildAbsolutePublicUrl(relPath);
                return (
                  <div
                    key={tok.id}
                    data-testid={`portal-token-row-${tok.id}`}
                    className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5 dark:border-slate-700 dark:bg-slate-800/70"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                            tok.portalKind === "family"
                              ? "bg-emerald-100 text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-200"
                              : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-[#F3DFA2]"
                          }`}
                        >
                          {FAMILY_STUDENT_PORTAL_KIND_LABELS_AR[tok.portalKind]}
                        </span>
                        <span className="text-xs font-black text-slate-900 dark:text-slate-100">
                          {tok.studentAliasCode}
                        </span>
                        {tok.labelAr && (
                          <span className="text-[11px] text-slate-600 dark:text-slate-300">
                            · {tok.labelAr}
                          </span>
                        )}
                      </div>

                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                          tok.isRevoked
                            ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
                            : "bg-emerald-50 text-[#0D5C46] dark:bg-emerald-950/60 dark:text-emerald-200"
                        }`}
                      >
                        {tok.isRevoked
                          ? "مُبطل"
                          : `نشط · ${formatS14Count(tok.accessCount, "visit", numeralMode)}`}
                      </span>
                    </div>

                    <p
                      dir="ltr"
                      className="mt-1.5 break-all font-mono text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      {fullUrl}
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewQrTokenId(tok.id)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                        عرض QR
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(tok.id, fullUrl)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-[#0D5C46] px-2.5 text-[11px] font-black text-white"
                      >
                        {copiedId === tok.id ? (
                          <Check className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copiedId === tok.id ? "تم النسخ" : "نسخ الرابط"}
                      </button>
                      {!tok.isRevoked && (
                        <>
                          <a
                            href={relPath}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#C8A24B] bg-[#FFFDF7] px-2.5 text-[11px] font-black text-[#7A5710] dark:bg-slate-900 dark:text-[#F3DFA2]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            فتح البوابة
                          </a>
                          <button
                            type="button"
                            data-testid={`revoke-portal-token-${tok.id}`}
                            disabled={isRevokingId === tok.id}
                            onClick={() => void onRevokeToken(tok.id)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-[11px] font-black text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            إبطال الرابط
                          </button>
                        </>
                      )}
                    </div>

                    <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                      {formatS14Text(
                        `ينتهي في: ${tok.expiresAtIso.slice(0, 10)} · عدد الزيارات: ${formatS14Number(tok.accessCount, numeralMode)}`,
                        numeralMode,
                      )}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

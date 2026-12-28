/**
 * SERS v8.1-S10a (`KS-06`) — Pure SSR-Safe Paperless School 10-Tools Studio View
 *
 * Tabs:
 * 1. حزمة الـ 10 أدوات وإنشاء رابط التوقيع (`/p/action/:token` + QR)
 * 2. سجل الحزم والتواقيع وتنزيل إيصال A4 PDF
 * 3. صندوق مراجعة أعذار غياب أولياء الأمور (قبول / رفض)
 */
import { useId, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Ban,
  CalendarCheck2,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSignature,
  QrCode,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PAPERLESS_TOOL_BY_KIND,
  PAPERLESS_TOOL_CATALOG_10,
  PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR,
  buildParentActionPath,
  type PaperlessToolKind,
} from "@shared/launch-ops-contracts";
import { generateQRDataURL } from "@/lib/qr-utils";
import {
  buildLaunchOpsPublicUrl,
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
  formatLaunchOpsText,
  getExcuseStatusBadgeClass,
  getExcuseStatusLabelAr,
  getPacketStatusBadgeClass,
  getPacketStatusLabelAr,
} from "./launch-ops-formatters";
import type { PaperlessExcuseView, PaperlessPacketView } from "./launch-ops-ui-types";

export type PaperlessStudioTabId = "tools-builder" | "packets-log" | "excuses-inbox";

export interface PaperlessStudioViewProps {
  packets: readonly PaperlessPacketView[];
  excuses: readonly PaperlessExcuseView[];
  numeralMode: NumeralMode;
  activeTab: PaperlessStudioTabId;
  onTabChange: (tab: PaperlessStudioTabId) => void;
  privacyBlockedMessage?: string | null;
  onDismissPrivacyBlocked?: () => void;
  isCreatingPacket?: boolean;
  exportingPacketId?: number | null;
  revokingPacketId?: number | null;
  reviewingExcuseId?: number | null;
  onCreatePacket: (input: {
    toolKind: PaperlessToolKind;
    studentAliasLabel: string;
    gradeSectionLabel?: string;
    titleAr: string;
    approvedParentSummaryAr: string;
    expiresInHours: number;
  }) => void | Promise<void>;
  onRevokePacket: (packetId: number) => void | Promise<void>;
  onExportReceiptPdf: (packetId: number) => void | Promise<void>;
  onReviewExcuse: (input: {
    excuseId: number;
    decision: "approved" | "rejected";
    reviewNoteAr?: string;
  }) => void | Promise<void>;
}

export function PaperlessStudioView({
  packets,
  excuses,
  numeralMode,
  activeTab,
  onTabChange,
  privacyBlockedMessage = null,
  onDismissPrivacyBlocked,
  isCreatingPacket = false,
  exportingPacketId = null,
  revokingPacketId = null,
  reviewingExcuseId = null,
  onCreatePacket,
  onRevokePacket,
  onExportReceiptPdf,
  onReviewExcuse,
}: PaperlessStudioViewProps) {
  const idPrefix = useId();
  const defaultTool = PAPERLESS_TOOL_CATALOG_10[0]!;
  const [selectedToolKind, setSelectedToolKind] = useState<PaperlessToolKind>(defaultTool.kind);
  const [studentAliasLabel, setStudentAliasLabel] = useState("طالب 4/أ — رقم 104");
  const [gradeSectionLabel, setGradeSectionLabel] = useState("الرابع الابتدائي — أ");
  const [titleAr, setTitleAr] = useState(defaultTool.titleAr);
  const [approvedParentSummaryAr, setApprovedParentSummaryAr] = useState(
    defaultTool.defaultSummaryTemplateAr,
  );
  const [expiresInHours, setExpiresInHours] = useState(defaultTool.defaultExpiryHours);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});

  const handleSelectTool = (kind: PaperlessToolKind) => {
    const def = PAPERLESS_TOOL_BY_KIND[kind];
    setSelectedToolKind(kind);
    setTitleAr(def.titleAr);
    setApprovedParentSummaryAr(def.defaultSummaryTemplateAr);
    setExpiresInHours(def.defaultExpiryHours);
  };

  const packetQrMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const pkt of packets) {
      try {
        map.set(
          pkt.id,
          generateQRDataURL(buildLaunchOpsPublicUrl(buildParentActionPath(pkt.actionToken)), 4),
        );
      } catch {
        // SSR-safe skip
      }
    }
    return map;
  }, [packets]);

  const handleCopyActionLink = async (token: string) => {
    const url = buildLaunchOpsPublicUrl(buildParentActionPath(token));
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
      }
      setCopiedToken(token);
      setTimeout(() => setCopiedToken((cur) => (cur === token ? null : cur)), 2000);
    } catch {
      // safe fallback
    }
  };

  const handleSubmitCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!studentAliasLabel.trim() || !titleAr.trim() || approvedParentSummaryAr.trim().length < 10) {
      return;
    }
    await onCreatePacket({
      toolKind: selectedToolKind,
      studentAliasLabel: studentAliasLabel.trim(),
      gradeSectionLabel: gradeSectionLabel.trim() || undefined,
      titleAr: titleAr.trim(),
      approvedParentSummaryAr: approvedParentSummaryAr.trim(),
      expiresInHours,
    });
  };

  const pendingExcusesCount = excuses.filter((e) => e.status === "pending").length;

  return (
    <div className="space-y-6" data-testid="paperless-studio-view">
      {/* 3 Accessible RTL Tabs */}
      <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
        <div
          role="tablist"
          aria-label="أقسام استوديو مدرسة بلا ورق"
          className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "tools-builder"}
            data-testid="paperless-tab-tools"
            onClick={() => onTabChange("tools-builder")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "tools-builder"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <FileSignature className="h-4 w-4" aria-hidden="true" />
            أدوات التوقيع الـ {formatLaunchOpsNumber(10, numeralMode)} وإنشاء رابط
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "packets-log"}
            data-testid="paperless-tab-packets"
            onClick={() => onTabChange("packets-log")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "packets-log"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            سجل الحزم وإيصالات A4 ({formatLaunchOpsNumber(packets.length, numeralMode)})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "excuses-inbox"}
            data-testid="paperless-tab-excuses"
            onClick={() => onTabChange("excuses-inbox")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "excuses-inbox"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
            أعذار الغياب ({formatLaunchOpsNumber(pendingExcusesCount, numeralMode)} قيد المراجعة)
          </button>
        </div>
      </div>

      {/* PDPL Diagnosis Block Banner */}
      {privacyBlockedMessage && (
        <div
          role="alert"
          data-testid="paperless-pdpl-blocked-alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs leading-6 text-rose-950"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{privacyBlockedMessage}</span>
          </div>
          {onDismissPrivacyBlocked && (
            <button
              type="button"
              onClick={onDismissPrivacyBlocked}
              className="shrink-0 rounded-lg px-2 py-1 font-bold text-rose-800 hover:bg-rose-100"
            >
              إغلاق
            </button>
          )}
        </div>
      )}

      {/* TAB 1: 10 Paperless Tools Catalog + Disclosure Packet Composer */}
      {activeTab === "tools-builder" && (
        <div className="space-y-6">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-black text-slate-950">
                اختر إحدى أدوات مدرسة بلا ورق ({formatLaunchOpsCount(PAPERLESS_TOOL_CATALOG_10.length, "tool", numeralMode)})
              </h2>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-bold text-[#0D5C46]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                جدار خصوصية PDPL مفعّل تلقائيًا
              </span>
            </div>

            <div
              data-testid="paperless-10-tools-grid"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5"
            >
              {PAPERLESS_TOOL_CATALOG_10.map((tool) => {
                const isSelected = selectedToolKind === tool.kind;
                return (
                  <button
                    key={tool.kind}
                    type="button"
                    data-testid={`paperless-tool-${tool.kind}`}
                    onClick={() => handleSelectTool(tool.kind)}
                    className={`flex flex-col items-start rounded-2xl border p-3.5 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                      isSelected
                        ? "border-[#0D5C46] bg-[#0D5C46]/8 shadow-xs"
                        : "border-slate-200 bg-white hover:border-[#0D5C46]/45"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="rounded-md bg-[#0D5C46]/10 px-2 py-0.5 font-mono text-[10px] font-black text-[#0D5C46]">
                        {tool.code}
                      </span>
                      <span className="text-[10px] font-bold text-slate-500">{tool.categoryAr}</span>
                    </div>
                    <p className="mt-2 text-xs font-black leading-5 text-slate-950">
                      {tool.shortTitleAr}
                    </p>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-slate-600">
                      {tool.titleAr}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-base font-black text-slate-950">
              إصدار رابط توقيع إلكتروني لولي الأمر ({PAPERLESS_TOOL_BY_KIND[selectedToolKind].code})
            </h3>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              {PAPERLESS_TOOL_BY_KIND[selectedToolKind].descriptionAr}
            </p>

            <form onSubmit={handleSubmitCreate} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label
                    htmlFor={`${idPrefix}-student-alias`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    معرّف الطالب / اسمه المعتمد <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id={`${idPrefix}-student-alias`}
                    type="text"
                    required
                    value={studentAliasLabel}
                    onChange={(e) => setStudentAliasLabel(e.target.value)}
                    data-testid="paperless-student-alias-input"
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-grade`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    الصف والشعبة
                  </label>
                  <input
                    id={`${idPrefix}-grade`}
                    type="text"
                    value={gradeSectionLabel}
                    onChange={(e) => setGradeSectionLabel(e.target.value)}
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-expiry`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    صلاحية الرابط (بالساعات)
                  </label>
                  <input
                    id={`${idPrefix}-expiry`}
                    type="number"
                    min={1}
                    max={720}
                    value={expiresInHours}
                    onChange={(e) => setExpiresInHours(Number(e.target.value) || 72)}
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-title`}
                  className="block text-xs font-bold text-slate-700"
                >
                  عنوان الإقرار / الوثيقة <span className="text-rose-600">*</span>
                </label>
                <input
                  id={`${idPrefix}-title`}
                  type="text"
                  required
                  value={titleAr}
                  onChange={(e) => setTitleAr(e.target.value)}
                  data-testid="paperless-title-input"
                  className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-summary`}
                  className="block text-xs font-bold text-slate-700"
                >
                  الملخص المعتمد لولي الأمر (يُفحص تلقائيًا ضد تسرب التشخيصات الطبية) <span className="text-rose-600">*</span>
                </label>
                <textarea
                  id={`${idPrefix}-summary`}
                  rows={3}
                  required
                  value={approvedParentSummaryAr}
                  onChange={(e) => setApprovedParentSummaryAr(e.target.value)}
                  data-testid="paperless-summary-input"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500">
                  يُنشأ رابط فريد `/p/action/:token` ورمز QR ورمز تحقق من 12 خانة دون حاجة لتسجيل دخول ولي الأمر.
                </p>
                <button
                  type="submit"
                  disabled={isCreatingPacket}
                  data-testid="create-disclosure-packet-btn"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
                >
                  <Send className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  {isCreatingPacket ? "جارٍ الإصدار..." : "إنشاء حزمة التوقيع ورمز QR"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* TAB 2: Packets Log, QR Copy & Signed A4 PDF Receipt Export */}
      {activeTab === "packets-log" && (
        <section className="space-y-4" data-testid="paperless-packets-list">
          {packets.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
              لا توجد حزم توقيع مُصدرة بعد. ابدأ بإنشاء أول حزمة من تبويب «أدوات التوقيع الـ 10».
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {packets.map((pkt) => {
                const toolMeta = PAPERLESS_TOOL_BY_KIND[pkt.toolKind];
                const qrUrl = packetQrMap.get(pkt.id);
                const actionPath = buildParentActionPath(pkt.actionToken);
                return (
                  <article
                    key={pkt.id}
                    data-testid={`paperless-packet-card-${pkt.id}`}
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-[#0D5C46]/10 px-2 py-0.5 font-mono text-[10px] font-black text-[#0D5C46]">
                            {toolMeta?.code ?? pkt.toolKind}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${getPacketStatusBadgeClass(pkt.status)}`}
                          >
                            {getPacketStatusLabelAr(pkt.status)}
                          </span>
                        </div>
                        <h3 className="text-sm font-black text-slate-950">
                          {formatLaunchOpsText(pkt.titleAr, numeralMode)}
                        </h3>
                        <p className="text-xs text-slate-600">
                          الطالب: <strong className="text-slate-900">{pkt.studentAliasLabel}</strong>
                          {pkt.gradeSectionLabel ? ` · ${pkt.gradeSectionLabel}` : ""}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500" dir="ltr">
                          Verify: {pkt.verifyCode12}
                        </p>
                        {pkt.signedByName && (
                          <p className="text-xs font-bold text-[#0D5C46]">
                            تم التوقيع بواسطة: {pkt.signedByName}
                          </p>
                        )}
                      </div>

                      {qrUrl && (
                        <img
                          src={qrUrl}
                          alt={`رمز QR لوثيقة ${pkt.titleAr}`}
                          className="h-20 w-20 shrink-0 rounded-xl border border-slate-200 bg-white p-1"
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <button
                        type="button"
                        data-testid={`copy-packet-link-${pkt.id}`}
                        onClick={() => void handleCopyActionLink(pkt.actionToken)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        {copiedToken === pkt.actionToken ? "تم نسخ الرابط" : "نسخ رابط ولي الأمر"}
                      </button>

                      <a
                        href={actionPath}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#0D5C46]/30 bg-emerald-50/70 px-3 text-xs font-bold text-[#0D5C46] hover:bg-emerald-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        فتح البوابة
                      </a>

                      <button
                        type="button"
                        disabled={exportingPacketId === pkt.id}
                        data-testid={`export-packet-pdf-${pkt.id}`}
                        onClick={() => void onExportReceiptPdf(pkt.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-xs font-bold text-white hover:bg-[#0A4A38] disabled:opacity-60"
                      >
                        <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                        {exportingPacketId === pkt.id ? "جارٍ التصدير..." : "إيصال A4 PDF"}
                      </button>

                      {pkt.status === "pending" && (
                        <button
                          type="button"
                          disabled={revokingPacketId === pkt.id}
                          onClick={() => void onRevokePacket(pkt.id)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          إلغاء الرابط
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Parent Absence Excuses Review Inbox */}
      {activeTab === "excuses-inbox" && (
        <section className="space-y-4" data-testid="paperless-excuses-inbox">
          {excuses.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
              لا توجد أعذار غياب مرفوعة من أولياء الأمور حتى الآن.
            </div>
          ) : (
            <div className="space-y-3">
              {excuses.map((excuse) => (
                <article
                  key={excuse.id}
                  data-testid={`paperless-excuse-card-${excuse.id}`}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${getExcuseStatusBadgeClass(excuse.status)}`}
                        >
                          {getExcuseStatusLabelAr(excuse.status)}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                          {PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR[excuse.excuseCategory]}
                        </span>
                        <span className="text-xs font-bold text-slate-500">
                          تاريخ الغياب: {formatLaunchOpsNumber(excuse.absenceDateIso, numeralMode)}
                        </span>
                      </div>
                      <h3 className="text-sm font-black text-slate-950">
                        {excuse.studentAliasLabel} — ولي الأمر: {excuse.guardianName}
                      </h3>
                    </div>
                  </div>

                  <p className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-700">
                    {excuse.guardianNoteAr}
                  </p>

                  {excuse.attachmentFileName && (
                    <p className="text-[11px] font-bold text-[#0D5C46]">
                      مرفق ولي الأمر: {excuse.attachmentFileName}
                    </p>
                  )}

                  {excuse.status === "pending" ? (
                    <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        aria-label="ملاحظة مراجعة العذر"
                        value={reviewNotes[excuse.id] ?? ""}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [excuse.id]: e.target.value }))
                        }
                        placeholder="ملاحظة اعتماد أو سبب الرفض (اختياري)..."
                        className="min-h-10 flex-1 rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={reviewingExcuseId === excuse.id}
                          data-testid={`approve-excuse-${excuse.id}`}
                          onClick={() =>
                            void onReviewExcuse({
                              excuseId: excuse.id,
                              decision: "approved",
                              reviewNoteAr: reviewNotes[excuse.id]?.trim() || undefined,
                            })
                          }
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                          اعتماد العذر
                        </button>
                        <button
                          type="button"
                          disabled={reviewingExcuseId === excuse.id}
                          data-testid={`reject-excuse-${excuse.id}`}
                          onClick={() =>
                            void onReviewExcuse({
                              excuseId: excuse.id,
                              decision: "rejected",
                              reviewNoteAr: reviewNotes[excuse.id]?.trim() || undefined,
                            })
                          }
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-4 text-xs font-black text-rose-800 hover:bg-rose-100 disabled:opacity-60"
                        >
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                          رفض
                        </button>
                      </div>
                    </div>
                  ) : (
                    excuse.reviewNoteAr && (
                      <p className="text-xs font-bold text-slate-600">
                        ملاحظة المراجعة: {excuse.reviewNoteAr}
                      </p>
                    )
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

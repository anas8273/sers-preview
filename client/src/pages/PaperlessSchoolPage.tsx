/**
 * SERS v8.1-S10a (`KS-06`) — Paperless School Finger-Signature Studio (`/support/paperless`)
 *
 * Luxury Diriyah Emerald/Gold RTL studio for:
 * - 10 Paperless School Finger-Signature Tools (`PAPERLESS_TOOL_CATALOG_10`)
 * - Creating privacy-walled `parent_disclosure_packets` with `/p/action/:token` link & QR
 * - Downloading signed A4 PDF receipts (`headerMode: "commercial"`)
 * - Reviewing submitted parent absence excuses
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Building2, FileSignature, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type { PaperlessToolKind } from "@shared/launch-ops-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  PaperlessStudioView,
  type PaperlessStudioTabId,
} from "@/components/launch-ops/PaperlessStudioView";
import {
  extractLaunchOpsErrorInfo,
  formatLaunchOpsNumber,
  triggerLaunchOpsBase64Download,
} from "@/components/launch-ops/launch-ops-formatters";
import type {
  PaperlessExcuseView,
  PaperlessPacketView,
} from "@/components/launch-ops/launch-ops-ui-types";

export default function PaperlessSchoolPage() {
  const [activeTab, setActiveTab] = useState<PaperlessStudioTabId>("tools-builder");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [privacyBlockedMessage, setPrivacyBlockedMessage] = useState<string | null>(null);
  const [exportingPacketId, setExportingPacketId] = useState<number | null>(null);
  const [revokingPacketId, setRevokingPacketId] = useState<number | null>(null);
  const [reviewingExcuseId, setReviewingExcuseId] = useState<number | null>(null);

  useEffect(() => {
    document.title = "مدرسة بلا ورق وتوقيع ولي الأمر بالإصبع (KS-06) | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const needsSchoolSelection = orgs.length > 1 && selectedOrgId === undefined;
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة";
  const hasOrg = Boolean(activeOrgId);

  const packetsQuery = trpc.paperless.listDisclosurePackets.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const excusesQuery = trpc.paperless.listAbsenceExcuses.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const createPacketMut = trpc.paperless.createDisclosurePacket.useMutation();
  const revokePacketMut = trpc.paperless.revokeDisclosurePacket.useMutation();
  const exportPdfMut = trpc.paperless.exportSignedReceiptPdf.useMutation();
  const reviewExcuseMut = trpc.paperless.reviewAbsenceExcuse.useMutation();

  const packetViews: PaperlessPacketView[] = useMemo(
    () =>
      (packetsQuery.data?.items ?? []).map((p) => ({
        id: p.id,
        toolKind: p.toolKind,
        titleAr: p.titleAr,
        studentAliasLabel: p.studentAliasLabel,
        gradeSectionLabel: p.gradeSectionLabel,
        approvedParentSummaryAr: p.approvedParentSummaryAr,
        actionToken: p.actionToken,
        verifyCode12: p.verifyCodeDisplay || p.verifyCode12,
        status: p.status,
        signedByName: p.signedByName,
        guardianRelationAr: p.guardianRelationAr,
        signedAtIso: p.signedAtIso,
        expiresAtIso: p.expiresAtIso,
        createdAtIso: p.createdAtIso,
      })),
    [packetsQuery.data],
  );

  const excuseViews: PaperlessExcuseView[] = useMemo(
    () =>
      (excusesQuery.data?.items ?? []).map((e) => ({
        id: e.id,
        packetId: e.packetId,
        studentAliasLabel: e.studentAliasLabel,
        excuseCategory: e.excuseCategory,
        absenceDateIso: e.absenceDateIso,
        guardianName: e.guardianName,
        guardianNoteAr: e.guardianNoteAr,
        attachmentFileName: e.attachmentMeta?.fileName ?? null,
        status: e.status,
        reviewNoteAr: e.reviewNoteAr,
        createdAtIso: e.createdAtIso,
      })),
    [excusesQuery.data],
  );

  const handleCreatePacket = async (input: {
    toolKind: PaperlessToolKind;
    studentAliasLabel: string;
    gradeSectionLabel?: string;
    titleAr: string;
    approvedParentSummaryAr: string;
    expiresInHours: number;
  }) => {
    if (!activeOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا.");
      return;
    }
    setPrivacyBlockedMessage(null);
    try {
      const res = await createPacketMut.mutateAsync({
        organizationId: activeOrgId,
        toolKind: input.toolKind,
        studentAliasLabel: input.studentAliasLabel,
        gradeSectionLabel: input.gradeSectionLabel,
        titleAr: input.titleAr,
        approvedParentSummaryAr: input.approvedParentSummaryAr,
        expiresInHours: input.expiresInHours,
      });
      toast.success(
        `تم إنشاء رابط التوقيع بنجاح — رمز التحقق: ${res.packet.verifyCodeDisplay || res.packet.verifyCode12}.`,
      );
      setActiveTab("packets-log");
      await packetsQuery.refetch();
    } catch (err: unknown) {
      const info = extractLaunchOpsErrorInfo(err);
      if (info.isDiagnosisLeak) {
        setPrivacyBlockedMessage(info.messageAr);
      }
      toast.error(info.messageAr);
    }
  };

  const handleRevokePacket = async (packetId: number) => {
    if (!activeOrgId) return;
    setRevokingPacketId(packetId);
    try {
      await revokePacketMut.mutateAsync({ organizationId: activeOrgId, packetId });
      toast.success("تم إلغاء رابط التوقيع وإيقاف صلاحيته فورًا.");
      await packetsQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setRevokingPacketId(null);
    }
  };

  const handleExportReceiptPdf = async (packetId: number) => {
    if (!activeOrgId) return;
    setExportingPacketId(packetId);
    try {
      const res = await exportPdfMut.mutateAsync({
        organizationId: activeOrgId,
        packetId,
        numeralMode,
      });
      triggerLaunchOpsBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success("تم توليد وتنزيل إيصال التوقيع الرسمي A4 PDF بنجاح.");
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setExportingPacketId(null);
    }
  };

  const handleReviewExcuse = async (input: {
    excuseId: number;
    decision: "approved" | "rejected";
    reviewNoteAr?: string;
  }) => {
    if (!activeOrgId) return;
    setReviewingExcuseId(input.excuseId);
    try {
      await reviewExcuseMut.mutateAsync({
        organizationId: activeOrgId,
        excuseId: input.excuseId,
        decision: input.decision,
        reviewNoteAr: input.reviewNoteAr,
      });
      toast.success(
        input.decision === "approved"
          ? "تم قبول عذر الغياب واعتماده."
          : "تم تحديث حالة عذر الغياب إلى مرفوض.",
      );
      await excusesQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setReviewingExcuseId(null);
    }
  };

  const counts = packetsQuery.data?.countsByStatus;
  const excuseCounts = excusesQuery.data?.countsByStatus;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="paperless-school-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <FileSignature className="h-3.5 w-3.5" aria-hidden="true" />
                  مدرسة بلا ورق — 10 أدوات بتوقيع الإصبع (KS-06)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  جدار خصوصية PDPL · SHA-256 · إيصال A4 فوري
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مركز مدرسة بلا ورق وتوقيع أولياء الأمور — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                أصدر روابط توقيع فورية لولي الأمر بلا تسجيل دخول، وتابع التواقيع الموثقة ببصمة رقمية، وراجع أعذار الغياب المرفوعة إلكترونيًا مع تصدير إيصالات A4 PDF معتمدة.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="اختيار المدرسة"
                    value={activeOrgId ?? ""}
                    onChange={(e) => setSelectedOrgId(Number(e.target.value) || undefined)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    {orgs.length > 1 && <option value="">اختر المدرسة...</option>}
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          {/* Live KPI Ribbon */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">أدوات بلا ورق</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLaunchOpsNumber(10, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">حزم موقّعة وموثّقة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(counts?.signed ?? 0, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">بانتظار التوقيع</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(counts?.pending ?? 0, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">أعذار قيد المراجعة</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLaunchOpsNumber(excuseCounts?.pending ?? 0, numeralMode)}
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة لحزمة الإطلاق"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/visit-readiness"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              محاكاة يوم الزيارة والـ 11 كتيبًا
            </Link>
            <Link
              href="/teaching/class-visit"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              الزيارة الصفية (25 معيارًا)
            </Link>
            <Link
              href="/tools/pdf-audit"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              فحص PDF قديم بالذكاء الاصطناعي
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-bold text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة من القائمة أعلاه لعزل حزم التوقيع وأعذار الغياب.
          </section>
        )}

        <PaperlessStudioView
          packets={packetViews}
          excuses={excuseViews}
          numeralMode={numeralMode}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          privacyBlockedMessage={privacyBlockedMessage}
          onDismissPrivacyBlocked={() => setPrivacyBlockedMessage(null)}
          isCreatingPacket={createPacketMut.isPending}
          exportingPacketId={exportingPacketId}
          revokingPacketId={revokingPacketId}
          reviewingExcuseId={reviewingExcuseId}
          onCreatePacket={handleCreatePacket}
          onRevokePacket={handleRevokePacket}
          onExportReceiptPdf={handleExportReceiptPdf}
          onReviewExcuse={handleReviewExcuse}
        />
      </div>
    </main>
  );
}

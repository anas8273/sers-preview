import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileText,
  FolderKanban,
  Info,
  Link2,
  Loader2,
  PencilLine,
  Plus,
  RefreshCw,
  Send,
  Paperclip,
  Trash2,
  UserRound,
} from "lucide-react";
import { useLocation, useRoute } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import PortfolioReferencePanel from "@/components/PortfolioReferencePanel";
import { trpc } from "@/lib/trpc";
import { isReportIdentityFieldKey } from "@shared/report-appearance";
import {
  evaluateWorkReadiness,
  formatScanStatusAr,
  formatVerificationStatusAr,
  formatWorkAssetRoleAr,
  type WorkAssetRole,
} from "@shared/evidence-readiness";

const statusLabel = {
  draft: "مسودة",
  in_review: "قيد المراجعة",
  approved: "معتمد",
  archived: "مؤرشف",
} as const;

export interface WorkAssetLinkValidationResult {
  valid: boolean;
  captionError: string | null;
  normalizedCaption: string | undefined;
}

/**
 * Validates work-asset linking client-side before sending to `domain.asset.linkToWork`
 * so `execution_proof` links always carry a non-empty Arabic justification `caption` (P1-17).
 */
export function validateWorkAssetLinkInput(input: {
  assetId?: number;
  role: WorkAssetRole;
  caption?: string;
}): WorkAssetLinkValidationResult {
  const normalizedCaption = input.caption?.trim() ? input.caption.trim().slice(0, 1000) : undefined;
  if (!input.assetId || !Number.isInteger(input.assetId) || input.assetId <= 0) {
    return { valid: false, captionError: null, normalizedCaption };
  }
  if (input.role === "execution_proof" && !normalizedCaption) {
    return {
      valid: false,
      captionError: "أدخل وصفًا أو مسوغًا يوضح صلة شاهد التنفيذ بالعمل قبل الربط.",
      normalizedCaption: undefined,
    };
  }
  return { valid: true, captionError: null, normalizedCaption };
}

export default function WorkDetail() {
  const [location, setLocation] = useLocation();
  const [, params] = useRoute<{ id: string }>("/work/:id");
  const workId = Number(params?.id);
  const validWorkId = Number.isInteger(workId) && workId > 0;
  const [selectedAssetId, setSelectedAssetId] = useState<number | undefined>();
  const [selectedAssetRole, setSelectedAssetRole] = useState<WorkAssetRole>("supporting_material");
  const [selectedAssetCaption, setSelectedAssetCaption] = useState("");
  const [captionValidationError, setCaptionValidationError] = useState<string | null>(null);
  const captionInputRef = useRef<HTMLInputElement>(null);
  const [selectedObservedAt, setSelectedObservedAt] = useState("");
  const [selectedVersionId, setSelectedVersionId] = useState<number | undefined>();
  const [selectedReviewerId, setSelectedReviewerId] = useState<number | undefined>();
  const [editYearId, setEditYearId] = useState<number | undefined>();
  const [editTermId, setEditTermId] = useState<number | undefined>();
  const [yearSavedNotice, setYearSavedNotice] = useState(false);

  const utils = trpc.useUtils();
  const workQuery = trpc.domain.work.get.useQuery(
    { id: workId },
    { enabled: validWorkId, retry: false },
  );
  const isSelfEvaluationWork = workQuery.data?.metadata?.module === "self_evaluation";
  const yearsQuery = trpc.account.academicYears.useQuery(undefined, { retry: false });
  const assetsQuery = trpc.domain.asset.list.useQuery(undefined, { retry: false });
  const reusableGrantsQuery = trpc.shareGrant.listReusableForPersonal.useQuery(undefined, {
    enabled: workQuery.data?.ownerType === "personal",
    retry: false,
  });
  const versionsQuery = trpc.reviewSupport.versions.useQuery(
    { workItemId: workId },
    { enabled: validWorkId, retry: false },
  );
  const reportDraftQuery = trpc.domain.reportDraft.get.useQuery(
    { workItemId: workId },
    { enabled: validWorkId && workQuery.data?.type === "report", retry: false },
  );
  const portfolioDraftQuery = trpc.domain.portfolioDraft.get.useQuery(
    { workItemId: workId },
    {
      enabled: validWorkId && workQuery.data?.type === "portfolio" && !isSelfEvaluationWork,
      retry: false,
    },
  );
  const organizationId = workQuery.data?.ownerType === "organization"
    ? workQuery.data.ownerOrganizationId ?? undefined
    : undefined;
  const reviewersQuery = trpc.reviewSupport.reviewers.useQuery(
    { organizationId: organizationId ?? 0 },
    { enabled: Boolean(organizationId), retry: false },
  );

  const linkAsset = trpc.domain.asset.linkToWork.useMutation({
    onSuccess: async () => {
      setSelectedAssetId(undefined);
      setSelectedAssetCaption("");
      setCaptionValidationError(null);
      setSelectedObservedAt("");
      await utils.domain.work.get.invalidate({ id: workId });
    },
  });
  const unlinkAsset = trpc.domain.asset.unlinkFromWork.useMutation({
    onSuccess: async () => {
      await utils.domain.work.get.invalidate({ id: workId });
    },
  });
  const updateWork = trpc.domain.work.update.useMutation({
    onSuccess: async () => {
      setYearSavedNotice(true);
      await Promise.all([
        utils.domain.work.get.invalidate({ id: workId }),
        utils.domain.work.list.invalidate(),
      ]);
    },
  });
  const requestReview = trpc.domain.review.request.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.domain.work.get.invalidate({ id: workId }),
        utils.domain.work.list.invalidate(),
        utils.domain.review.list.invalidate(),
      ]);
      setLocation("/reviews");
    },
  });
  const copyToPersonal = trpc.domain.work.copyToPersonal.useMutation({
    onSuccess: async copied => {
      await utils.domain.work.list.invalidate();
      if (copied?.id) {
        setLocation(`/work/${copied.id}`);
      }
    },
  });
  const [archiveReason, setArchiveReason] = useState("");
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false);
  const archiveWork = trpc.domain.work.archive.useMutation({
    onSuccess: async () => {
      setShowArchiveConfirm(false);
      setArchiveReason("");
      await Promise.all([
        utils.domain.work.get.invalidate({ id: workId }),
        utils.domain.work.list.invalidate(),
      ]);
    },
  });

  useEffect(() => {
    setSelectedAssetId(undefined);
    setSelectedAssetCaption("");
    setCaptionValidationError(null);
    setSelectedVersionId(undefined);
    setSelectedReviewerId(undefined);
    setYearSavedNotice(false);
    linkAsset.reset();
    unlinkAsset.reset();
    updateWork.reset();
    requestReview.reset();
    copyToPersonal.reset();
    archiveWork.reset();
    setShowArchiveConfirm(false);
    setArchiveReason("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId]);

  const linkedIds = useMemo(
    () => new Set((workQuery.data?.assets ?? []).map(asset => asset.id)),
    [workQuery.data?.assets],
  );
  const availableAssets = useMemo(() => {
    const work = workQuery.data;
    if (!work) return [];
    const direct = (assetsQuery.data ?? []).filter(asset => {
      if (linkedIds.has(asset.id)) return false;
      return work.ownerType === "personal"
        ? asset.ownerType === "personal"
        : asset.ownerType === "organization" &&
            asset.ownerOrganizationId === work.ownerOrganizationId;
    }).map(a => ({ id: a.id, title: a.title, kind: a.kind, viaShareGrant: false }));

    if (work.ownerType === "personal") {
      const seen = new Set(direct.map(d => d.id));
      for (const g of reusableGrantsQuery.data ?? []) {
        if (!linkedIds.has(g.assetId) && !seen.has(g.assetId)) {
          direct.push({
            id: g.assetId,
            title: `${g.title} (شاهد مدرسي مأذون — منزوع بيانات الطلاب)`,
            kind: g.kind,
            viaShareGrant: true,
          });
        }
      }
    }
    return direct;
  }, [assetsQuery.data, linkedIds, reusableGrantsQuery.data, workQuery.data]);

  const versions = versionsQuery.data ?? [];
  const reviewers = reviewersQuery.data ?? [];
  const scopeYears = useMemo(
    () => (yearsQuery.data ?? []).filter(year =>
      workQuery.data?.ownerType === "personal"
        ? year.ownerUserId !== null
        : year.organizationId === workQuery.data?.ownerOrganizationId,
    ),
    [yearsQuery.data, workQuery.data?.ownerType, workQuery.data?.ownerOrganizationId],
  );
  const chosenYear = useMemo(
    () => scopeYears.find(year => year.id === editYearId),
    [scopeYears, editYearId],
  );
  const readiness = useMemo(() => {
    const work = workQuery.data;
    if (!work || work.metadata?.module === "self_evaluation") return undefined;
    if (work.type === "report" ? !reportDraftQuery.data : !portfolioDraftQuery.data) return undefined;
    const hasReportFields = Object.entries(reportDraftQuery.data?.draft.fields ?? {}).some(([key, value]) => !isReportIdentityFieldKey(key) && (
      typeof value === "string"
        ? value.trim().length > 0
        : Array.isArray(value)
          ? value.length > 0
          : value !== undefined && value !== null
    ));
    const hasPortfolioContent = Boolean(
      (portfolioDraftQuery.data?.draft.entries?.length ?? 0) > 0,
    );
    const hasSubstantiveContent = work.type === "report" ? hasReportFields : hasPortfolioContent;

    return evaluateWorkReadiness({
      workType: work.type === "portfolio" ? "portfolio" : "report",
      linkedAssets: work.assets.map(asset => ({
        id: asset.id,
        kind: asset.kind === "file" || asset.kind === "link" || asset.kind === "text" ? asset.kind : "text",
        title: asset.title,
        role: asset.role,
        scanStatus: asset.scanStatus,
        verificationStatus: asset.verificationStatus,
        verifiedByName: asset.verifiedByName,
        verifiedAt: asset.verifiedAt,
        observedAt: asset.observedAt,
      })),
      hasAcademicContext: Boolean(work.academicYearId || work.academicContext?.yearLabel),
      hasSubstantiveContent,
      versionCount: versions.length || work.currentVersionNumber,
      linkedStandardsCount: work.linkedStandardsCount,
    });
  }, [
    workQuery.data,
    versions.length,
    reportDraftQuery.data,
    portfolioDraftQuery.data,
  ]);

  useEffect(() => {
    if (!workQuery.data) return;
    setEditYearId(workQuery.data.academicYearId ?? undefined);
    setEditTermId(workQuery.data.academicTermId ?? undefined);
  }, [workQuery.data?.academicYearId, workQuery.data?.academicTermId]);

  if (!validWorkId) {
    return <main className="min-h-screen bg-[#F8FAFC] p-8 text-sm text-red-700" dir="rtl">معرّف العمل غير صالح.</main>;
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="min-w-0 lg:mr-72">
        <div className="mx-auto max-w-6xl min-w-0 px-4 py-8 sm:px-6 sm:py-10">
          <button type="button" onClick={() => setLocation("/work")} className="mr-12 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-slate-700 hover:text-teal-700 lg:mr-0">
            <ArrowRight className="h-4 w-4" /> العودة إلى أعمالي
          </button>

          {workQuery.isLoading && (
            <div role="status" className="mt-8 flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-600"><Loader2 className="ml-2 h-4 w-4 animate-spin" />جاري تحميل العمل...</div>
          )}
          {workQuery.error && (
            <div role="alert" className="mt-8 min-w-0 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
              <p className="[overflow-wrap:anywhere]">{workQuery.error.message}</p>
              <button
                type="button"
                disabled={workQuery.isFetching}
                onClick={() => void workQuery.refetch()}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" /> إعادة المحاولة
              </button>
            </div>
          )}

          {workQuery.data && (
            <>
              <section className="mt-6 min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                      {workQuery.data.type === "report" ? <FileText className="h-5 w-5" /> : <FolderKanban className="h-5 w-5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          data-testid={workQuery.data.status === "archived" ? "work-archived-badge" : undefined}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                            workQuery.data.status === "archived"
                              ? "bg-slate-800 text-white"
                              : workQuery.data.status === "approved"
                                ? "bg-emerald-50 text-emerald-800"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {statusLabel[workQuery.data.status]}
                        </span>
                        <span className="rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-800">نسخة {workQuery.data.currentVersionNumber}</span>
                      </div>
                      <h1 className="mt-3 text-2xl font-black text-slate-950 [overflow-wrap:anywhere]" style={{ fontFamily: "'Tajawal', sans-serif" }}>{workQuery.data.title}</h1>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        {workQuery.data.ownerType === "personal" ? <UserRound className="h-3.5 w-3.5" /> : <Building2 className="h-3.5 w-3.5" />}
                        {workQuery.data.ownerType === "personal" ? "ملكية شخصية" : "ملكية مدرسية"}
                        {workQuery.data.assignment && (
                          <span className={`max-w-full rounded-full px-2.5 py-0.5 text-[11px] font-bold [overflow-wrap:anywhere] ${workQuery.data.assignment.writable ? "bg-teal-50 text-teal-800" : "bg-amber-100 text-amber-900"}`}>
                            التكليف: {workQuery.data.assignment.rolePackTitleAr} ({workQuery.data.assignment.writable ? "نشط" : workQuery.data.assignment.effectiveStatus})
                          </span>
                        )}
                      </div>
                      {workQuery.data.assignment && !workQuery.data.assignment.writable && (
                        <p role="status" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950 [overflow-wrap:anywhere]">
                          هذا التكليف منتهٍ أو مسحوب أو معاد إسناده؛ الأعمال المعتمدة السابقة محفوظة للقراءة فقط ولا يمكن تعديل العمل أو تثبيت نسخة جديدة.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-col gap-3 sm:w-full sm:max-w-[16rem] md:max-w-[20rem] lg:max-w-[18rem] xl:max-w-md sm:items-end">
                    {isSelfEvaluationWork && (
                      <button type="button" onClick={() => setLocation(`/self-evaluation?cycleId=${workId}`)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-teal-800">
                        <ClipboardCheck className="h-4 w-4" /> فتح في وحدة التقويم الذاتي
                      </button>
                    )}
                    {workQuery.data.type === "report" && (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => setLocation(`/work/${workId}/report`)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-teal-800">
                          <PencilLine className="h-4 w-4" /> فتح محرر التقرير
                        </button>
                        {workQuery.data.viewerCanWrite && (
                          <button type="button" onClick={() => setLocation(`/assistant?workId=${workId}`)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-bold text-teal-900 hover:bg-teal-100">
                            استكمال بمساعد التقارير
                          </button>
                        )}
                      </div>
                    )}
                    {workQuery.data.ownerType === "organization" &&
                      workQuery.data.viewerIsCreator &&
                      workQuery.data.viewerCanWrite &&
                      !isSelfEvaluationWork && (
                        <button
                          type="button"
                          disabled={copyToPersonal.isPending}
                          onClick={() => copyToPersonal.mutate({ id: workId })}
                          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-teal-200 bg-white px-4 py-2.5 text-xs font-bold text-teal-900 shadow-sm hover:bg-teal-50 disabled:opacity-50"
                        >
                          {copyToPersonal.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                          نسخ الهيكل لمساحتي الشخصية
                        </button>
                      )}
                    {workQuery.data.status === "approved" && !isSelfEvaluationWork && (
                      <div className="w-full space-y-2">
                        {!showArchiveConfirm ? (
                          <button
                            type="button"
                            data-testid="work-archive-btn"
                            onClick={() => setShowArchiveConfirm(true)}
                            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                          >
                            <Archive className="h-4 w-4" />
                            أرشفة العمل المعتمد
                          </button>
                        ) : (
                          <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 space-y-2">
                            <p className="text-xs font-bold text-slate-900">
                              تأكيد أرشفة العمل المعتمد (يبقى محفوظًا للقراءة فقط مع جميع النسخ والمراجعات):
                            </p>
                            <input
                              type="text"
                              aria-label="سبب الأرشفة (اختياري)"
                              value={archiveReason}
                              onChange={e => setArchiveReason(e.target.value)}
                              placeholder="ملاحظة الأرشفة (اختياري)"
                              maxLength={500}
                              className="min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                            />
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                data-testid="work-archive-confirm-btn"
                                disabled={archiveWork.isPending}
                                onClick={() =>
                                  archiveWork.mutate({
                                    id: workId,
                                    reason: archiveReason.trim() || undefined,
                                  })
                                }
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                              >
                                {archiveWork.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
                                تأكيد الأرشفة
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowArchiveConfirm(false)}
                                className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                              >
                                إلغاء
                              </button>
                            </div>
                            {archiveWork.error && (
                              <p role="alert" className="text-xs text-red-700 [overflow-wrap:anywhere]">
                                {archiveWork.error.message}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {workQuery.data.status === "archived" && (
                      <div
                        role="status"
                        data-testid="work-archived-notice"
                        className="w-full rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-2.5 text-xs font-bold text-slate-800"
                      >
                        هذا العمل مؤرشف ومحفوظ للقراءة فقط؛ تبقى جميع النسخ الثابتة والمراجعات والمخرجات مصونة.
                      </div>
                    )}
                    {copyToPersonal.error && (
                      <p role="alert" className="w-full max-w-md text-xs text-red-700 [overflow-wrap:anywhere]">{copyToPersonal.error.message}</p>
                    )}
                    <div className="w-full max-w-md rounded-xl border border-teal-100 bg-teal-50 px-4 py-3 text-xs leading-6 text-teal-900">
                      الشواهد تبقى أصولًا مستقلة. إزالة الربط من هذا العمل لا تحذف الأصل من المكتبة.
                      {workQuery.data.ownerType === "organization" && " تنشئ نسخة الهيكل مسودة شخصية بعنوان جديد وحقول فارغة. يبقى النص والشواهد في المدرسة. يُستخدم القالب العام إذا كان قالب المدرسة خارج كتالوج سيرس."}
                    </div>
                  </div>
                </div>
              </section>

              <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)]">
                <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0"><p className="text-xs font-bold text-teal-700">إعادة الاستخدام</p><h2 className="mt-1 text-lg font-bold text-slate-950">الشواهد المرتبطة</h2></div>
                    <span className="max-w-full rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 [overflow-wrap:anywhere]">{workQuery.data.assets.length} شاهد</span>
                  </div>

                  {isSelfEvaluationWork ? (
                    <p className="mt-4 rounded-xl border border-teal-100 bg-teal-50/70 px-4 py-3 text-xs leading-6 text-teal-950">
                      ترتبط الشواهد في دورات التقويم الذاتي مباشرةً بكل مؤشر داخل صفحة التقويم الذاتي لضمان وضوح المبررات الواقعية لكل تقدير.
                    </p>
                  ) : (
                    <>
                      <div className="mt-4 space-y-3">
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                          <select
                            aria-label="اختر شاهدًا من المكتبة"
                            disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived"}
                            value={selectedAssetId ?? ""}
                            onChange={event => setSelectedAssetId(Number(event.target.value) || undefined)}
                            className="w-full min-w-0 max-w-full sm:flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm disabled:opacity-50"
                          >
                            <option value="">اختر شاهدًا من المكتبة</option>
                            {availableAssets.map(asset => <option key={asset.id} value={asset.id}>{asset.title} — {asset.kind}</option>)}
                          </select>
                          <select
                            aria-label="دور الشاهد"
                            disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived"}
                            value={selectedAssetRole}
                            onChange={event => {
                              const nextRole = event.target.value as WorkAssetRole;
                              setSelectedAssetRole(nextRole);
                              if (nextRole !== "execution_proof") setCaptionValidationError(null);
                            }}
                            className="w-full min-w-0 max-w-full sm:w-auto rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold disabled:opacity-50"
                          >
                            <option value="supporting_material">مادة مساندة</option>
                            <option value="execution_proof">دليل تنفيذ</option>
                          </select>
                          <input
                            type="date"
                            aria-label="تاريخ الملاحظة أو التنفيذ"
                            disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived"}
                            value={selectedObservedAt}
                            onChange={event => setSelectedObservedAt(event.target.value)}
                            className="w-full min-w-0 max-w-full sm:w-auto rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs disabled:opacity-50"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const validation = validateWorkAssetLinkInput({
                                assetId: selectedAssetId,
                                role: selectedAssetRole,
                                caption: selectedAssetCaption,
                              });
                              if (!validation.valid) {
                                if (validation.captionError) {
                                  setCaptionValidationError(validation.captionError);
                                  captionInputRef.current?.focus();
                                }
                                return;
                              }
                              setCaptionValidationError(null);
                              linkAsset.mutate({
                                workItemId: workId,
                                assetId: selectedAssetId!,
                                role: selectedAssetRole,
                                caption: validation.normalizedCaption,
                                observedAt: selectedObservedAt ? new Date(`${selectedObservedAt}T00:00:00Z`) : undefined,
                              });
                            }}
                            disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived" || !selectedAssetId || linkAsset.isPending}
                            className="inline-flex min-h-11 w-full sm:w-auto shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                          >
                            {linkAsset.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} ربط الشاهد
                          </button>
                        </div>
                        <div>
                          <label htmlFor="work-asset-caption" className="block text-xs font-bold text-slate-700">
                            {selectedAssetRole === "execution_proof" ? (
                              <>
                                وصف الشاهد ومسوّغ الارتباط بالعمل{" "}
                                <span className="text-red-600" aria-hidden="true">*</span>
                                <span className="mr-1 font-normal text-amber-800">(مطلوب لدليل التنفيذ)</span>
                              </>
                            ) : (
                              "وصف الشاهد (اختياري)"
                            )}
                          </label>
                          <input
                            ref={captionInputRef}
                            id="work-asset-caption"
                            name="assetCaption"
                            type="text"
                            maxLength={1000}
                            required={selectedAssetRole === "execution_proof"}
                            disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived"}
                            value={selectedAssetCaption}
                            onChange={event => {
                              setSelectedAssetCaption(event.target.value);
                              if (captionValidationError && event.target.value.trim()) {
                                setCaptionValidationError(null);
                              }
                            }}
                            aria-invalid={captionValidationError ? "true" : "false"}
                            aria-describedby={captionValidationError ? "work-asset-caption-error" : "work-asset-caption-hint"}
                            placeholder={
                              selectedAssetRole === "execution_proof"
                                ? "مثال: صورة توثيق حضور الطلاب للورشة بتاريخ 1448/03/12هـ"
                                : "ملاحظة توضيحية اختيارية حول الشاهد..."
                            }
                            className={`mt-1.5 min-h-11 w-full rounded-xl border bg-white px-3 py-2 text-xs outline-none transition disabled:opacity-50 ${
                              captionValidationError
                                ? "border-red-400 bg-red-50/40 focus:border-red-500 focus:ring-2 focus:ring-red-100"
                                : "border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                            }`}
                          />
                          <p id="work-asset-caption-hint" className="mt-1 text-[11px] text-slate-500">
                            {selectedAssetRole === "execution_proof"
                              ? "يلزم إدخال وصف واضح يثبت صلة الشاهد بتنفيذ العمل ليظهر في التقرير والمراجعة."
                              : "يمكنك إضافة وصف مختصر يوضح سياق المادة المساندة داخل العمل."}
                          </p>
                          {captionValidationError && (
                            <p id="work-asset-caption-error" role="alert" className="mt-1 text-xs font-bold text-red-700">
                              {captionValidationError}
                            </p>
                          )}
                        </div>
                      </div>
                      {linkAsset.error && <p role="alert" className="mt-2 text-xs text-red-700 [overflow-wrap:anywhere]">{linkAsset.error.message}</p>}
                      {unlinkAsset.error && <p role="alert" className="mt-2 text-xs text-red-700 [overflow-wrap:anywhere]">{unlinkAsset.error.message}</p>}
                    </>
                  )}

                  {workQuery.data.assets.length === 0 ? (
                    <div className="mt-5 rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-sm text-slate-600">لا توجد شواهد مرتبطة. أضفها من المكتبة بدل إعادة الرفع.</div>
                  ) : (
                    <div className="mt-5 space-y-3">
                      {workQuery.data.assets.map(asset => (
                        <div key={`${asset.id}-${asset.role}`} className="flex min-w-0 items-start gap-3 rounded-xl border border-slate-200 p-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-50 text-slate-600"><Link2 className="h-4 w-4" /></div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-slate-900">{asset.title}</p>
                            {asset.caption && (
                              <p className="mt-1 text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">{asset.caption}</p>
                            )}
                            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="max-w-full rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 [overflow-wrap:anywhere]">{formatWorkAssetRoleAr(asset.role)}</span>
                              <span className="max-w-full rounded bg-cyan-50 px-2 py-0.5 font-semibold text-cyan-800 [overflow-wrap:anywhere]">{formatScanStatusAr(asset.scanStatus, asset.kind)}</span>
                              <span className={`max-w-full rounded px-2 py-0.5 font-semibold [overflow-wrap:anywhere] ${asset.verificationStatus === "verified" ? "bg-emerald-50 text-emerald-800" : asset.verificationStatus === "rejected_relevance" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
                                {formatVerificationStatusAr(asset.verificationStatus, asset.verifiedByName)}
                              </span>
                              {asset.viaShareGrant && (
                                <span className="max-w-full rounded bg-teal-50 px-2 py-0.5 font-semibold text-teal-800 [overflow-wrap:anywhere]">منقول بإذن المدرسة · منزوع بيانات الطلاب</span>
                              )}
                            </div>
                          </div>
                          {workQuery.data.viewerCanWrite && workQuery.data.status !== "archived" && (
                            <button type="button" onClick={() => unlinkAsset.mutate({ workItemId: workId, assetId: asset.id, role: asset.role })} disabled={unlinkAsset.isPending} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-50" aria-label={`إزالة ربط ${asset.title}`}><Trash2 className="h-4 w-4" /></button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <div className="min-w-0 space-y-6">
                  {readiness && (
                    <section
                      aria-label="فحص جاهزية الشواهد قبل التقديم"
                      className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-teal-700">فحص استرشادي غير مانع</p>
                          <h2 className="mt-1 text-base font-bold text-slate-950">فحص جاهزية الشواهد قبل التقديم</h2>
                        </div>
                        <span
                          className={`max-w-full rounded-full border px-2.5 py-1 text-[11px] font-bold [overflow-wrap:anywhere] ${
                            readiness.status === "ready"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : readiness.status === "needs_attention"
                                ? "border-amber-200 bg-amber-50 text-amber-900"
                                : "border-slate-200 bg-slate-100 text-slate-700"
                          }`}
                        >
                          {readiness.summaryLabel}
                        </span>
                      </div>

                      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold [overflow-wrap:anywhere] ${
                            readiness.linkedFileCount > 0
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : "border-amber-200 bg-amber-50 text-amber-900"
                          }`}
                        >
                          <Paperclip className="h-3 w-3 shrink-0" />
                          {readiness.proofBadge}
                        </span>
                        <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700 [overflow-wrap:anywhere]">
                          {readiness.verificationBadge}
                        </span>
                        <span className="max-w-full text-[11px] text-slate-600 [overflow-wrap:anywhere]">
                          ملفات مرتبطة: {readiness.linkedFileCount} · روابط/نصوص: {readiness.supportingAssetCount}
                        </span>
                      </div>

                      <ul className="mt-4 space-y-2">
                        {readiness.checks.map(check => (
                          <li
                            key={check.key}
                            className="flex items-start gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs"
                          >
                            {check.status === "pass" ? (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                            ) : check.status === "advisory" ? (
                              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                            ) : (
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-slate-900 [overflow-wrap:anywhere]">{check.label}</p>
                              <p className="mt-0.5 leading-5 text-slate-600 [overflow-wrap:anywhere]">{check.detail}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {workQuery.data.type === "report" ? (
                    <section className="min-w-0 rounded-2xl border border-teal-200 bg-teal-50 p-5 shadow-sm sm:p-6">
                      <p className="text-xs font-bold text-teal-800">مصدر الحقيقة</p>
                      <h2 className="mt-1 text-lg font-bold text-slate-950">أنشئ النسخة من محرر التقرير</h2>
                      <p className="mt-2 text-xs leading-6 text-slate-700">حتى تحتوي النسخة على النص والقالب والشواهد معًا، لا يسمح هذا المسار بإنشاء لقطة تقرير ناقصة. افتح المحرر واحفظ التقرير ثم أنشئ النسخة هناك.</p>
                      <button type="button" onClick={() => setLocation(`/work/${workId}/report`)} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800">
                        <PencilLine className="h-4 w-4" /> تحرير التقرير وإنشاء نسخة
                      </button>
                    </section>
                  ) : isSelfEvaluationWork ? (
                    <section className="min-w-0 rounded-2xl border border-teal-200 bg-teal-50 p-5 shadow-sm sm:p-6">
                      <p className="text-xs font-bold text-teal-800">وحدة مستقلة</p>
                      <h2 className="mt-1 text-lg font-bold text-slate-950">تُدار هذه الدورة من صفحة التقويم الذاتي</h2>
                      <p className="mt-2 text-xs leading-6 text-slate-700">انتقل إلى صفحة التقويم الذاتي وخطة التحسين لاستعراض مؤشرات الدورة والمبررات الواقعية وإجراءات التحسين المرتبطة.</p>
                      <button type="button" onClick={() => setLocation(`/self-evaluation?cycleId=${workId}`)} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800">
                        <ClipboardCheck className="h-4 w-4" /> فتح في وحدة التقويم الذاتي
                      </button>
                    </section>
                  ) : (
                    <>
                      <PortfolioReferencePanel
                        key={workId}
                        workId={workId}
                        ownerType={workQuery.data.ownerType}
                        ownerOrganizationId={workQuery.data.ownerOrganizationId ?? null}
                        canWrite={workQuery.data.viewerCanWrite && workQuery.data.status !== "archived"}
                      />
                      <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                        <p className="text-xs font-bold text-teal-700">ملف الإنجاز المحلي</p>
                        <h2 className="mt-1 text-lg font-bold text-slate-950">المحتوى غير مرتبط بهذه النسخة السحابية</h2>
                        <p className="mt-2 text-xs leading-6 text-slate-600">هذا العمل يحتفظ حاليًا ببيانات وصفية وشواهد فقط، وليس نسخة مكتملة من محتوى ملف الإنجاز المحلي. لن ننشئ نسخة ناقصة أو نكتب إلى قاعدة البيانات تلقائيًا.</p>
                        <button type="button" onClick={() => setLocation("/portfolio")} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-bold text-teal-900 hover:bg-teal-100">
                          فتح منشئ ملف الإنجاز المحلي
                        </button>
                        <p className="mt-3 text-xs leading-5 text-slate-600">الاستيراد إلى Work سيكون اختياريًا لاحقًا بعد اعتماد عقد محتوى typed مع معاينة ومقارنة وتراجع، وليس تلقائيًا الآن.</p>
                      </section>
                    </>
                  )}

                  {workQuery.data.ownerType === "organization" &&
                    workQuery.data.viewerCanWrite &&
                    !(workQuery.data.type === "portfolio" && versions.length === 0) && (
                      <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                        <p className="text-xs font-bold text-teal-700">مراجعة مدرسية</p>
                        <h2 className="mt-1 text-lg font-bold text-slate-950">إرسال نسخة للمراجعة</h2>
                        <p className="mt-2 text-xs leading-6 text-slate-600">اختر نسخة محفوظة ومراجعًا مؤهلًا من نفس المدرسة. لن تتغير النسخة إذا عدّلت العمل بعد الإرسال.</p>

                        <label className="mt-4 block text-xs font-bold text-slate-700">النسخة</label>
                        <select value={selectedVersionId ?? ""} onChange={event => setSelectedVersionId(Number(event.target.value) || undefined)} className="mt-2 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                          <option value="">اختر نسخة ثابتة</option>
                          {versions.map(version => <option key={version.id} value={version.id}>نسخة {version.versionNumber}{version.reason ? ` — ${version.reason}` : ""}</option>)}
                        </select>

                        <label className="mt-4 block text-xs font-bold text-slate-700">المراجع</label>
                        <select value={selectedReviewerId ?? ""} onChange={event => setSelectedReviewerId(Number(event.target.value) || undefined)} className="mt-2 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                          <option value="">اختر المراجع</option>
                          {reviewers.map(reviewer => <option key={reviewer.userId} value={reviewer.userId}>{reviewer.name || `مستخدم ${reviewer.userId}`} — {reviewer.role}</option>)}
                        </select>

                        {reviewersQuery.data && reviewers.length === 0 && <p className="mt-3 text-xs leading-6 text-amber-800">لا يوجد مراجع مؤهل حاليًا في هذه المدرسة. يلزم عضو بدور reviewer أو admin أو owner.</p>}
                        <button type="button" onClick={() => selectedVersionId && selectedReviewerId && requestReview.mutate({ workVersionId: selectedVersionId, reviewerUserId: selectedReviewerId })} disabled={!selectedVersionId || !selectedReviewerId || requestReview.isPending} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50">
                          {requestReview.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} إرسال للمراجعة
                        </button>
                        {requestReview.error && <p role="alert" className="mt-3 text-xs text-red-700 [overflow-wrap:anywhere]">{requestReview.error.message}</p>}
                      </section>
                    )}

                  <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 shrink-0 text-teal-700" />
                      <h2 className="text-base font-bold text-slate-950">السنة والفصل الدراسي</h2>
                    </div>
                    <p className="mt-1 text-xs leading-6 text-slate-600 [overflow-wrap:anywhere]">
                      السياق الحالي:{" "}
                      <span className="max-w-full font-bold text-teal-800 [overflow-wrap:anywhere]">
                        {workQuery.data.academicContext
                          ? `${workQuery.data.academicContext.yearLabel}${workQuery.data.academicContext.termLabel ? ` · ${workQuery.data.academicContext.termLabel}` : ""}`
                          : "دون سنة دراسية محددة"}
                      </span>
                    </p>
                    <div className="mt-4 space-y-3">
                      <label className="block text-xs font-bold text-slate-700">
                        السنة الدراسية
                        <select
                          aria-label="ربط العمل بسنة دراسية"
                          value={editYearId ?? ""}
                          disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived" || updateWork.isPending}
                          onChange={event => {
                            setYearSavedNotice(false);
                            setEditYearId(Number(event.target.value) || undefined);
                            setEditTermId(undefined);
                          }}
                          className="mt-1.5 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal disabled:opacity-50"
                        >
                          <option value="">دون سنة دراسية</option>
                          {scopeYears.map(year => (
                            <option key={year.id} value={year.id}>{year.label}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs font-bold text-slate-700">
                        الفصل الدراسي
                        <select
                          aria-label="ربط العمل بفصل دراسي"
                          value={editTermId ?? ""}
                          disabled={!workQuery.data.viewerCanWrite || !chosenYear || workQuery.data.status === "archived" || updateWork.isPending}
                          onChange={event => {
                            setYearSavedNotice(false);
                            setEditTermId(Number(event.target.value) || undefined);
                          }}
                          className="mt-1.5 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal disabled:opacity-50"
                        >
                          <option value="">دون فصل محدد</option>
                          {chosenYear?.terms.map(term => (
                            <option key={term.id} value={term.id}>{term.label}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        disabled={!workQuery.data.viewerCanWrite || workQuery.data.status === "archived" || updateWork.isPending}
                        onClick={() => {
                          setYearSavedNotice(false);
                          updateWork.mutate({
                            id: workId,
                            academicYearId: editYearId ?? null,
                            academicTermId: editYearId ? (editTermId ?? null) : null,
                          });
                        }}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
                      >
                        {updateWork.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                        حفظ السنة والفصل
                      </button>
                      {yearSavedNotice && !updateWork.error && (
                        <p role="status" className="text-xs font-semibold text-teal-800">تم تحديث السنة والفصل الدراسي.</p>
                      )}
                      {updateWork.error && (
                        <p role="alert" className="text-xs text-red-700 [overflow-wrap:anywhere]">{updateWork.error.message}</p>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

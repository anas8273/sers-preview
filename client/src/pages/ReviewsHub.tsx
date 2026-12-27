import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock3,
  FileEdit,
  Loader2,
  MessageSquareText,
  RefreshCcw,
  UserCheck,
  XCircle,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import PrincipalPreReviewPanel from "@/components/PrincipalPreReviewPanel";
import { trpc } from "@/lib/trpc";
import {
  formatScanStatusAr,
  formatVerificationStatusAr,
  formatWorkAssetRoleAr,
} from "@shared/evidence-readiness";

const statusLabel = {
  pending: "بانتظار القرار",
  changes_requested: "طلب تعديل",
  approved: "معتمد",
  rejected: "مرفوض",
  cancelled: "ملغي",
} as const;

const statusClass = {
  pending: "bg-amber-50 text-amber-700",
  changes_requested: "bg-blue-50 text-blue-700",
  approved: "bg-emerald-50 text-emerald-700",
  rejected: "bg-red-50 text-red-700",
  cancelled: "bg-slate-100 text-slate-600",
} as const;

function readReviewIdFromUrl(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const raw = new URLSearchParams(window.location.search).get("reviewId");
  if (!raw || !/^[1-9][0-9]*$/.test(raw.trim())) return undefined;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function extractClauseReference(data: {
  workTitle?: string | null;
  report?: {
    fields?: Array<{ key: string; label: string; value?: unknown }>;
    evidence?: Array<{ title: string }>;
  } | null;
  portfolio?: { entries?: Array<{ sectionTitle?: string; title: string }> } | null;
  comments?: Array<{ anchor?: Record<string, unknown> | null }>;
}): string {
  for (const c of data.comments ?? []) {
    const anchor = c.anchor;
    if (anchor && typeof anchor === "object") {
      const ref = anchor.clauseRef ?? anchor.standardKey ?? anchor.section ?? anchor.fieldKey;
      if (typeof ref === "string" && ref.trim()) {
        return ref.trim();
      }
    }
  }
  const firstPortfolioSection = data.portfolio?.entries?.find(e => e.sectionTitle?.trim())?.sectionTitle?.trim();
  if (firstPortfolioSection) return firstPortfolioSection;
  const firstReportField = data.report?.fields?.[0]?.label?.trim();
  if (firstReportField) return `بند التقرير: ${firstReportField}`;
  return data.workTitle?.trim() || "كامل النسخة الثابتة";
}

export default function ReviewsHub() {
  const [location] = useLocation();
  const [selectedReviewId, setSelectedReviewId] = useState<number | undefined>(() => readReviewIdFromUrl());
  const [comment, setComment] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [newReviewerId, setNewReviewerId] = useState<number | undefined>();
  const [reassignNotice, setReassignNotice] = useState("");

  useEffect(() => {
    const fromUrl = readReviewIdFromUrl();
    if (fromUrl !== undefined) {
      setSelectedReviewId(fromUrl);
    }
  }, [location]);

  const utils = trpc.useUtils();
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false });
  const reviewsQuery = trpc.domain.review.list.useQuery(undefined, { retry: false });
  const reviewQuery = trpc.domain.review.get.useQuery(
    { id: selectedReviewId ?? 0 },
    { enabled: Boolean(selectedReviewId), retry: false },
  );
  const workAssetsQuery = trpc.domain.work.get.useQuery(
    { id: reviewQuery.data?.workId ?? 0 },
    { enabled: Boolean(reviewQuery.data?.workId), retry: false },
  );
  const verifyWorkAsset = trpc.domain.work.verifyAssetLink.useMutation({
    onSuccess: async () => {
      if (reviewQuery.data?.workId) {
        await utils.domain.work.get.invalidate({ id: reviewQuery.data.workId });
      }
      if (selectedReviewId) {
        await utils.domain.review.get.invalidate({ id: selectedReviewId });
      }
    },
  });
  const eligibleReviewersQuery = trpc.reviewSupport.reviewers.useQuery(
    { organizationId: reviewQuery.data?.ownerOrganizationId ?? 0 },
    { enabled: Boolean(reviewQuery.data?.canReassign && reviewQuery.data?.ownerOrganizationId), retry: false },
  );

  const addComment = trpc.domain.review.comment.useMutation({
    onSuccess: async () => {
      setComment("");
      if (selectedReviewId) await utils.domain.review.get.invalidate({ id: selectedReviewId });
    },
  });

  const decide = trpc.domain.review.decide.useMutation({
    onSuccess: async () => {
      setDecisionNote("");
      await utils.domain.review.list.invalidate();
      if (selectedReviewId) await utils.domain.review.get.invalidate({ id: selectedReviewId });
    },
  });

  const reassign = trpc.domain.review.reassign.useMutation({
    onSuccess: async () => {
      setNewReviewerId(undefined);
      setReassignNotice("تم تحويل المراجعة إلى المراجع الجديد وإشعاره بنجاح.");
      await utils.domain.review.list.invalidate();
      if (selectedReviewId) await utils.domain.review.get.invalidate({ id: selectedReviewId });
    },
  });

  const archiveApprovedWork = trpc.domain.work.archive.useMutation({
    onSuccess: async () => {
      if (reviewQuery.data?.workId) {
        await utils.domain.work.get.invalidate({ id: reviewQuery.data.workId });
      }
      await utils.domain.work.list.invalidate();
      if (selectedReviewId) await utils.domain.review.get.invalidate({ id: selectedReviewId });
    },
  });

  const incoming = useMemo(
    () => (reviewsQuery.data ?? []).filter(review => review.reviewerUserId === meQuery.data?.id),
    [reviewsQuery.data, meQuery.data?.id],
  );
  const outgoing = useMemo(
    () => (reviewsQuery.data ?? []).filter(review => review.requestedByUserId === meQuery.data?.id),
    [reviewsQuery.data, meQuery.data?.id],
  );
  const schoolSupervised = useMemo(
    () =>
      (reviewsQuery.data ?? []).filter(
        review =>
          review.reviewerUserId !== meQuery.data?.id &&
          review.requestedByUserId !== meQuery.data?.id,
      ),
    [reviewsQuery.data, meQuery.data?.id],
  );

  const availableSubstituteReviewers = useMemo(
    () =>
      (eligibleReviewersQuery.data ?? []).filter(
        r =>
          r.userId !== reviewQuery.data?.reviewerUserId &&
          r.userId !== reviewQuery.data?.requestedByUserId &&
          r.userId !== reviewQuery.data?.versionCreatedByUserId,
      ),
    [
      eligibleReviewersQuery.data,
      reviewQuery.data?.reviewerUserId,
      reviewQuery.data?.requestedByUserId,
      reviewQuery.data?.versionCreatedByUserId,
    ],
  );

  const selectReview = (reviewId: number) => {
    setSelectedReviewId(reviewId);
    setComment("");
    setDecisionNote("");
    setReassignNotice("");
    setNewReviewerId(undefined);
    addComment.reset();
    decide.reset();
    reassign.reset();
  };

  const renderCard = (review: NonNullable<typeof reviewsQuery.data>[number], direction: "incoming" | "outgoing" | "school") => (
    <button
      key={review.id}
      type="button"
      onClick={() => selectReview(review.id)}
      className={`w-full rounded-2xl border bg-white p-4 text-right shadow-sm transition hover:border-teal-200 hover:shadow-md ${
        selectedReviewId === review.id ? "border-teal-500 ring-1 ring-teal-500/30" : "border-slate-200"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-900">{review.workTitle}</p>
          <p className="mt-1 text-[11px] text-slate-500">
            نسخة ثابتة {review.versionNumber} (معرّف #{review.workVersionId}) ·{" "}
            {direction === "incoming" ? "وصلت إليك" : direction === "outgoing" ? "أرسلتها للمراجعة" : "إشراف إدارة المدرسة"}
          </p>
          <p className="mt-1 truncate text-[11px] text-slate-600">
            مقدم الطلب: {review.requestedByName || `مستخدم #${review.requestedByUserId}`} · المراجع:{" "}
            {review.reviewerName || `مستخدم #${review.reviewerUserId}`}
          </p>
          {review.decisionNote && review.decisionNote.trim().length > 0 && (
            <p className="mt-2 line-clamp-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 border border-slate-100">
              ملاحظة القرار: {review.decisionNote}
            </p>
          )}
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${statusClass[review.status]}`}>{statusLabel[review.status]}</span>
      </div>
      <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
        <Clock3 className="h-3.5 w-3.5" />
        {new Date(review.updatedAt).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })}
      </div>
    </button>
  );

  const hasDecisionPanel = Boolean(
    reviewQuery.data &&
      (reviewQuery.data.status !== "pending" || Boolean(reviewQuery.data.decisionNote?.trim())),
  );
  const clauseRef = reviewQuery.data ? extractClauseReference(reviewQuery.data) : "";
  const revisionHref = reviewQuery.data
    ? reviewQuery.data.report
      ? `/work/${reviewQuery.data.workId}/report`
      : `/work/${reviewQuery.data.workId}`
    : "";
  const isAuthorOrRequester = Boolean(
    reviewQuery.data &&
      meQuery.data?.id &&
      (reviewQuery.data.requestedByUserId === meQuery.data.id ||
        reviewQuery.data.versionCreatedByUserId === meQuery.data.id),
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
          <header className="mr-12 lg:mr-0">
            <p className="text-xs font-bold text-teal-700">المراجعات والاعتمادات</p>
            <h1 className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl" style={{ fontFamily: "'Tajawal', sans-serif" }}>المراجعات</h1>
            <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-600">كل قرار وملاحظة قرار هنا مرتبطان بنسخة ثابتة من العمل؛ أي تعديل لاحق ينشئ نسخة جديدة مع بقاء القرار الأول محفوظًا على نسخته.</p>
          </header>

          {(reviewsQuery.isLoading || meQuery.isLoading) && (
            <div className="mt-8 flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-600"><Loader2 className="ml-2 h-4 w-4 animate-spin" />جاري تحميل المراجعات...</div>
          )}

          {reviewsQuery.error && <div role="alert" className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{reviewsQuery.error.message}</div>}

          {reviewsQuery.data && reviewsQuery.data.length === 0 && (
            <section className="mt-8 rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-16 text-center">
              <MessageSquareText className="mx-auto h-9 w-9 text-slate-300" />
              <h2 className="mt-4 text-base font-bold text-slate-900">لا توجد مراجعات حاليًا</h2>
              <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-slate-600">أنشئ نسخة ثابتة من عمل مدرسي ثم أرسلها إلى مراجع مؤهل من المدرسة.</p>
            </section>
          )}

          {reviewsQuery.data && reviewsQuery.data.length > 0 && (
            <div className="mt-8 grid gap-6 lg:grid-cols-2">
              <section>
                <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-black text-slate-900">وصلت إليّ</h2><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">{incoming.length}</span></div>
                <div className="space-y-3">{incoming.length ? incoming.map(review => renderCard(review, "incoming")) : <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-600">لا توجد مراجعات واردة.</div>}</div>
              </section>
              <section>
                <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-black text-slate-900">أرسلتها</h2><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">{outgoing.length}</span></div>
                <div className="space-y-3">{outgoing.length ? outgoing.map(review => renderCard(review, "outgoing")) : <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-600">لم ترسل أي نسخة للمراجعة بعد.</div>}</div>
              </section>
              {schoolSupervised.length > 0 && (
                <section className="lg:col-span-2">
                  <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-black text-slate-900">مراجعات المدرسة (متابعة وتفويض الإدارة)</h2><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">{schoolSupervised.length}</span></div>
                  <div className="grid gap-3 sm:grid-cols-2">{schoolSupervised.map(review => renderCard(review, "school"))}</div>
                </section>
              )}
            </div>
          )}

          {selectedReviewId && (
            <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              {reviewQuery.isLoading && <div className="flex items-center text-sm text-slate-600"><Loader2 className="ml-2 h-4 w-4 animate-spin" />جاري تحميل تفاصيل المراجعة...</div>}
              {reviewQuery.error && (
                <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-950">
                  تعذر عرض هذه المراجعة ({reviewQuery.error.message}). قد تكون حُوّلت إلى مراجع آخر أو تغيرت صلاحية الوصول إليها.
                </div>
              )}
              {reviewQuery.data && (
                <>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-teal-700">تفاصيل المراجعة</p>
                      <h2 className="mt-1 text-lg font-black text-slate-950 [overflow-wrap:anywhere]">{reviewQuery.data.workTitle}</h2>
                      <p className="mt-1 text-xs text-slate-600">
                        نسخة ثابتة رقم {reviewQuery.data.versionNumber} (معرّف النسخة الثابتة: #{reviewQuery.data.workVersionId}) · مقدم الطلب:{" "}
                        <strong>{reviewQuery.data.requestedByName || `مستخدم #${reviewQuery.data.requestedByUserId}`}</strong>{" "}
                        · المراجع المعيّن:{" "}
                        <strong>{reviewQuery.data.reviewerName || `مستخدم #${reviewQuery.data.reviewerUserId}`}</strong>
                      </p>
                    </div>
                    <span className={`self-start rounded-full px-3 py-1.5 text-[11px] font-bold ${statusClass[reviewQuery.data.status]}`}>{statusLabel[reviewQuery.data.status]}</span>
                  </div>

                  {/* A43: Prominently display decisionNote on BOTH reviewer and author screens EVEN WHEN comments.length === 0 */}
                  {hasDecisionPanel && (
                    <section
                      aria-label="قرار المراجعة وملاحظة القرار"
                      data-testid="review-decision-note-panel"
                      className={`mt-5 rounded-2xl border p-4 sm:p-5 ${
                        reviewQuery.data.status === "approved"
                          ? "border-emerald-200 bg-emerald-50/70"
                          : reviewQuery.data.status === "changes_requested"
                            ? "border-blue-200 bg-blue-50/80"
                            : reviewQuery.data.status === "rejected"
                              ? "border-red-200 bg-red-50/80"
                              : "border-slate-200 bg-slate-50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="h-4 w-4 shrink-0 text-slate-800" />
                          <h3 className="text-sm font-black text-slate-950">
                            قرار المراجعة وملاحظة القرار — {statusLabel[reviewQuery.data.status]}
                          </h3>
                        </div>
                        {reviewQuery.data.decidedAt && (
                          <span className="text-[11px] font-semibold text-slate-600">
                            تاريخ القرار: {new Date(reviewQuery.data.decidedAt).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold text-slate-700">
                        <span className="rounded-lg bg-white/90 px-2.5 py-1 border border-slate-200">
                          النسخة الثابتة: #{reviewQuery.data.versionNumber} (معرّف #{reviewQuery.data.workVersionId})
                        </span>
                        <span className="rounded-lg bg-white/90 px-2.5 py-1 border border-slate-200">
                          مرجع البند: {clauseRef}
                        </span>
                        <span className="rounded-lg bg-white/90 px-2.5 py-1 border border-slate-200">
                          المراجع: {reviewQuery.data.reviewerName || `مستخدم #${reviewQuery.data.reviewerUserId}`}
                        </span>
                      </div>

                      <div className="mt-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
                        <p className="text-[11px] font-bold text-slate-500">سبب وملاحظة القرار:</p>
                        {reviewQuery.data.decisionNote && reviewQuery.data.decisionNote.trim().length > 0 ? (
                          <p
                            data-testid="review-decision-note-text"
                            className="mt-1 whitespace-pre-wrap break-words text-sm font-semibold leading-7 text-slate-900"
                          >
                            {reviewQuery.data.decisionNote}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-slate-500">
                            لم تُرفق ملاحظة نصية إضافية مع هذا القرار.
                          </p>
                        )}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-[11px] leading-5 text-slate-600">
                          يبقى هذا القرار مثبتًا على النسخة الثابتة #{reviewQuery.data.versionNumber} (معرّف #{reviewQuery.data.workVersionId}) دون تعديل عند تقديم نسخة لاحقة.
                        </p>
                        {(reviewQuery.data.status === "changes_requested" || reviewQuery.data.status === "rejected") &&
                          isAuthorOrRequester && (
                            <Link
                              href={revisionHref}
                              data-testid="review-submit-revision-link"
                              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                            >
                              <FileEdit className="h-4 w-4" />
                              تعديل العمل وتقديم نسخة جديدة (#{reviewQuery.data.versionNumber + 1})
                            </Link>
                          )}
                        {reviewQuery.data.status === "approved" &&
                          workAssetsQuery.data?.status === "approved" && (
                            <button
                              type="button"
                              data-testid="review-archive-work-btn"
                              disabled={archiveApprovedWork.isPending}
                              onClick={() =>
                                archiveApprovedWork.mutate({
                                  id: reviewQuery.data!.workId,
                                  reason: "أرشفة العمل بعد اعتماده من المراجعة",
                                })
                              }
                              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                            >
                              {archiveApprovedWork.isPending ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Archive className="h-4 w-4" />
                              )}
                              أرشفة العمل المعتمد
                            </button>
                          )}
                        {reviewQuery.data.status === "approved" &&
                          workAssetsQuery.data?.status === "archived" && (
                            <span
                              data-testid="review-work-archived-badge"
                              className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-3 py-1.5 text-[11px] font-bold text-white"
                            >
                              <Archive className="h-3.5 w-3.5" />
                              مؤرشف (محفوظ للقراءة فقط)
                            </span>
                          )}
                      </div>
                      {archiveApprovedWork.error && (
                        <p role="alert" className="mt-2 text-xs font-bold text-red-700">
                          {archiveApprovedWork.error.message}
                        </p>
                      )}
                    </section>
                  )}

                  {reviewQuery.data.report && (
                    <section aria-label="محتوى النسخة المرسلة" className="mt-5 space-y-4 border-t border-slate-100 pt-5">
                      <h3 className="font-bold text-slate-900">محتوى النسخة المرسلة</h3>
                      {reviewQuery.data.report.fields.map(field => (
                        <div key={field.key}>
                          <h4 className="text-xs font-bold text-slate-600">{field.label}</h4>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-7">{field.value}</p>
                        </div>
                      ))}
                      {reviewQuery.data.report.evidence.length > 0 && (
                        <div><h4 className="text-xs font-bold text-slate-600">الشواهد المختارة في هذه النسخة</h4>
                          <ul className="mt-2 space-y-2 text-sm leading-6">{reviewQuery.data.report.evidence.map((asset, index) => (
                            <li key={index} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                              <div className="font-bold text-slate-900">{asset.title}{asset.caption && <span className="font-normal text-slate-600"> — {asset.caption}</span>}</div>
                              <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                                <span className="rounded bg-slate-200 px-2 py-0.5 text-slate-800">{asset.roleLabel || formatWorkAssetRoleAr(asset.role)}</span>
                                {asset.scanStatusLabel && <span className="rounded bg-cyan-50 px-2 py-0.5 text-cyan-800">{asset.scanStatusLabel}</span>}
                                <span className={`rounded px-2 py-0.5 ${asset.verificationStatus === "verified" ? "bg-emerald-50 text-emerald-800" : asset.verificationStatus === "rejected_relevance" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
                                  {asset.verificationStatusLabel || formatVerificationStatusAr(asset.verificationStatus, asset.verifiedByName)}
                                </span>
                              </div>
                            </li>
                          ))}</ul>
                        </div>
                      )}
                      {reviewQuery.data.reviewerUserId === meQuery.data?.id && reviewQuery.data.status === "pending" && (workAssetsQuery.data?.assets?.length ?? 0) > 0 && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                          <h4 className="text-xs font-bold text-slate-900">التحقق البشري من الشواهد المرتبطة بالعمل</h4>
                          <div className="mt-2 space-y-2">
                            {(workAssetsQuery.data?.assets ?? []).map(asset => (
                              <div key={`${asset.id}-${asset.role}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                                <div className="min-w-0">
                                  <p className="font-bold text-slate-900">{asset.title}</p>
                                  <p className="text-[11px] text-slate-600">
                                    {formatWorkAssetRoleAr(asset.role)} · {formatScanStatusAr(asset.scanStatus, asset.kind)} · {formatVerificationStatusAr(asset.verificationStatus, asset.verifiedByName)}
                                  </p>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  <button
                                    type="button"
                                    disabled={verifyWorkAsset.isPending}
                                    onClick={() => verifyWorkAsset.mutate({ workItemId: reviewQuery.data!.workId, assetId: asset.id, decision: "verified" })}
                                    className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                                  >
                                    توثيق الشاهد
                                  </button>
                                  <button
                                    type="button"
                                    disabled={verifyWorkAsset.isPending}
                                    onClick={() => verifyWorkAsset.mutate({ workItemId: reviewQuery.data!.workId, assetId: asset.id, decision: "rejected_relevance", note: "غير ذي صلة بموضوع العمل" })}
                                    className="rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                                  >
                                    رفض لعدم الصلة
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                          {verifyWorkAsset.error && <p role="alert" className="mt-2 text-xs text-red-700">{verifyWorkAsset.error.message}</p>}
                        </div>
                      )}
                    </section>
                  )}

                  <div className="mt-4">
                    <PrincipalPreReviewPanel
                      workTitle={reviewQuery.data.workTitle ?? `عمل #${reviewQuery.data.workId}`}
                      workType="evidence"
                      contentSummary={reviewQuery.data.portfolio?.introduction || reviewQuery.data.workTitle || "شاهد مقدم للمراجعة"}
                      onUseNote={note => setDecisionNote(note)}
                    />
                  </div>

                  {reviewQuery.data.portfolio && (
                    <section aria-label="محتوى ملف الإنجاز المرسل" className="mt-5 space-y-3 border-t border-slate-100 pt-5">
                      <h3 className="font-bold text-slate-900">محتوى ملف الإنجاز المرسل</h3>
                      {reviewQuery.data.portfolio.introduction && (
                        <div>
                          <h4 className="text-xs font-bold text-slate-600">المقدمة المهنية</h4>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-7 text-slate-800">
                            {reviewQuery.data.portfolio.introduction}
                          </p>
                        </div>
                      )}
                      {reviewQuery.data.portfolio.entries.length > 0 && (
                        <div>
                          <h4 className="text-xs font-bold text-slate-600">الأعمال والشواهد المضمنة</h4>
                          <ul className="mt-1 list-inside list-disc text-sm leading-7 text-slate-800">
                            {reviewQuery.data.portfolio.entries.map((entry, idx) => (
                              <li key={idx}>
                                {entry.sectionTitle ? `${entry.sectionTitle}: ` : ""}
                                {entry.title}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  )}

                  <div className="mt-5 border-t border-slate-100 pt-5">
                    <h3 className="text-sm font-bold text-slate-900">التعليقات</h3>
                    <div className="mt-3 space-y-2">
                      {reviewQuery.data.comments.length === 0 && (
                        <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
                          {reviewQuery.data.decisionNote?.trim()
                            ? "لا توجد تعليقات إضافية (ملاحظة القرار معروضة أعلاه بوضوح)."
                            : "لا توجد تعليقات بعد."}
                        </p>
                      )}
                      {reviewQuery.data.comments.map(item => (
                        <div key={item.id} className="rounded-xl border border-slate-200 p-3">
                          <p className="text-sm leading-7 text-slate-700">{item.content}</p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            {new Date(item.createdAt).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex gap-2">
                      <input value={comment} onChange={event => setComment(event.target.value)} maxLength={4000} placeholder="أضف تعليقًا على النسخة..." className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-400 focus-visible:ring-2 focus-visible:ring-teal-500" />
                      <button type="button" onClick={() => comment.trim() && addComment.mutate({ reviewId: selectedReviewId, content: comment.trim() })} disabled={!comment.trim() || addComment.isPending} className="min-h-11 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50">إرسال</button>
                    </div>
                    {addComment.error && <p role="alert" className="mt-2 text-xs text-red-700">{addComment.error.message}</p>}
                  </div>

                  {reviewQuery.data.canReassign && reviewQuery.data.status === "pending" && (
                    <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        <UserCheck className="h-4 w-4 text-teal-700" />
                        إعادة تعيين / تفويض المراجع
                      </h3>
                      <p className="mt-1 text-xs leading-6 text-slate-600">
                        عند انشغال المراجع الحالي أو تغير دوره، يمكن لمالك/مدير المدرسة أو مرسل النسخة تحويل المراجعة المعلقة إلى مراجع مؤهل آخر دون إنشاء نسخة جديدة.
                      </p>
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <select
                          aria-label="اختر المراجع البديل"
                          value={newReviewerId ?? ""}
                          onChange={e => setNewReviewerId(Number(e.target.value) || undefined)}
                          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                        >
                          <option value="">اختر مراجعًا بديلًا مؤهلًا</option>
                          {availableSubstituteReviewers.map(reviewer => (
                            <option key={reviewer.userId} value={reviewer.userId}>
                              {reviewer.name || `مستخدم ${reviewer.userId}`} — {reviewer.role}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!newReviewerId || reassign.isPending}
                          onClick={() => {
                            if (!newReviewerId) return;
                            setReassignNotice("");
                            reassign.mutate({ reviewId: selectedReviewId, reviewerUserId: newReviewerId });
                          }}
                          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                        >
                          {reassign.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
                          تحويل المراجعة
                        </button>
                      </div>
                      {eligibleReviewersQuery.data && availableSubstituteReviewers.length === 0 && (
                        <p className="mt-2 text-xs text-slate-600">
                          لا يوجد مراجع بديل آخر مؤهل حاليًا في المدرسة (يُستثنى معدّ النسخة ومقدم الطلب والمراجع الحالي منعًا للمراجعة الذاتية).
                        </p>
                      )}
                      {reassignNotice && <p role="status" className="mt-2 text-xs font-bold text-emerald-800">{reassignNotice}</p>}
                      {reassign.error && <p role="alert" className="mt-2 text-xs text-red-700">{reassign.error.message}</p>}
                    </div>
                  )}

                  {reviewQuery.data.reviewerUserId === meQuery.data?.id && reviewQuery.data.status === "pending" && (
                    <div className="mt-6 border-t border-slate-100 pt-5">
                      <h3 className="text-sm font-bold text-slate-900">قرار المراجع</h3>
                      <textarea value={decisionNote} onChange={event => setDecisionNote(event.target.value)} rows={3} maxLength={4000} placeholder="ملاحظة القرار (تظهر مباشرة للكاتب والمراجع حتى دون تعليقات)" className="mt-3 w-full resize-none rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-400 focus-visible:ring-2 focus-visible:ring-teal-500" />
                      <div className="mt-3 grid gap-2 sm:grid-cols-3">
                        <button type="button" onClick={() => decide.mutate({ reviewId: selectedReviewId, decision: "approved", note: decisionNote.trim() || undefined })} disabled={decide.isPending} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50"><CheckCircle2 className="h-4 w-4" />اعتماد</button>
                        <button type="button" onClick={() => decide.mutate({ reviewId: selectedReviewId, decision: "changes_requested", note: decisionNote.trim() || undefined })} disabled={decide.isPending} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50"><RefreshCcw className="h-4 w-4" />طلب تعديل</button>
                        <button type="button" onClick={() => decide.mutate({ reviewId: selectedReviewId, decision: "rejected", note: decisionNote.trim() || undefined })} disabled={decide.isPending} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50"><XCircle className="h-4 w-4" />رفض</button>
                      </div>
                      {decide.error && <p role="alert" className="mt-3 text-xs text-red-600">{decide.error.message}</p>}
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

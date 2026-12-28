import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  FileCheck2,
  FileEdit,
  Layers,
  Loader2,
  MessageSquareText,
  PartyPopper,
  RefreshCcw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  XCircle,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import PrincipalPreReviewPanel from "@/components/PrincipalPreReviewPanel";
import { Skeleton } from "@/components/ui/skeleton";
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
  pending: "border border-amber-200 bg-amber-50 text-amber-800",
  changes_requested: "border border-blue-200 bg-blue-50 text-blue-800",
  approved: "border border-emerald-200 bg-emerald-50 text-emerald-800",
  rejected: "border border-red-200 bg-red-50 text-red-800",
  cancelled: "border border-slate-200 bg-slate-100 text-slate-600",
} as const;

export interface ReviewQueueItemLike {
  id: number;
  status: string;
  reviewerUserId?: number;
}

/**
 * Pure queue-advancement helper for 1-Click «اعتماد والتالي» (Approve & Next).
 * Advances to the next pending item after `currentId`, wraps around to earlier
 * pending items if needed, skips already-decided items, and returns `null` when
 * no pending reviews remain.
 */
export function selectNextPendingReviewId(
  reviews: readonly ReviewQueueItemLike[],
  currentId: number | null | undefined,
  reviewerUserId?: number,
): number | null {
  const isEligible = (item: ReviewQueueItemLike) =>
    item.status === "pending" &&
    item.id !== currentId &&
    (reviewerUserId === undefined || item.reviewerUserId === reviewerUserId);

  if (currentId !== null && currentId !== undefined) {
    const currentIndex = reviews.findIndex(item => item.id === currentId);
    if (currentIndex >= 0) {
      for (let i = currentIndex + 1; i < reviews.length; i++) {
        if (isEligible(reviews[i])) return reviews[i].id;
      }
      for (let i = 0; i < currentIndex; i++) {
        if (isEligible(reviews[i])) return reviews[i].id;
      }
      return null;
    }
  }

  const first = reviews.find(isEligible);
  return first ? first.id : null;
}

export function countPendingReviews(
  reviews: readonly ReviewQueueItemLike[],
  reviewerUserId?: number,
): number {
  return reviews.filter(
    item =>
      item.status === "pending" &&
      (reviewerUserId === undefined || item.reviewerUserId === reviewerUserId),
  ).length;
}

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

export interface PostDecisionSelectionInput {
  freshReviews: readonly ReviewQueueItemLike[];
  decidedReviewId: number;
  reviewerUserId?: number;
  advanceToNext: boolean;
  decisionSelectionGen: number;
  currentSelectionGen: number;
}

export interface PostDecisionSelectionResult {
  shouldAdvance: boolean;
  nextReviewId: number | null;
  reason: "single_decision" | "manual_selection_changed" | "advanced" | "queue_completed";
}

/**
 * Pure post-decision queue resolution helper:
 * - Reads exclusively from the fresh post-invalidation review list so concurrently
 *   approved/decided items are skipped automatically.
 * - Never hijacks selection if the user manually switched reviews while the decision
 *   request was in flight (`currentSelectionGen !== decisionSelectionGen`).
 */
export function resolvePostDecisionSelection(
  input: PostDecisionSelectionInput,
): PostDecisionSelectionResult {
  if (!input.advanceToNext) {
    return { shouldAdvance: false, nextReviewId: null, reason: "single_decision" };
  }
  if (input.currentSelectionGen !== input.decisionSelectionGen) {
    return { shouldAdvance: false, nextReviewId: null, reason: "manual_selection_changed" };
  }
  const nextPendingId = selectNextPendingReviewId(
    input.freshReviews,
    input.decidedReviewId,
    input.reviewerUserId,
  );
  if (nextPendingId !== null) {
    return { shouldAdvance: true, nextReviewId: nextPendingId, reason: "advanced" };
  }
  return { shouldAdvance: true, nextReviewId: null, reason: "queue_completed" };
}

type QueueFilterKey = "all" | "pending_me" | "incoming" | "outgoing" | "school";

export default function ReviewsHub() {
  const [location] = useLocation();
  const [selectedReviewId, setSelectedReviewId] = useState<number | undefined>(() => readReviewIdFromUrl());
  const [queueFilter, setQueueFilter] = useState<QueueFilterKey>("all");
  const [comment, setComment] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [newReviewerId, setNewReviewerId] = useState<number | undefined>();
  const [reassignNotice, setReassignNotice] = useState("");
  const [queueFeedback, setQueueFeedback] = useState<{
    kind: "advanced" | "completed";
    message: string;
  } | null>(null);

  const decisionInFlightRef = useRef(false);
  const selectionGenRef = useRef(0);
  const pendingAdvanceRef = useRef<{
    reviewId: number;
    advance: boolean;
    selectionGen: number;
  } | null>(null);
  const detailPaneRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const fromUrl = readReviewIdFromUrl();
    if (fromUrl !== undefined) {
      selectionGenRef.current += 1;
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
      const intent = pendingAdvanceRef.current;
      pendingAdvanceRef.current = null;
      try {
        if (!intent || selectionGenRef.current === intent.selectionGen) {
          setDecisionNote("");
        }

        let freshList: ReviewQueueItemLike[];
        try {
          freshList = await utils.domain.review.list.fetch(undefined, { staleTime: 0 });
        } catch {
          await utils.domain.review.list.invalidate();
          freshList = utils.domain.review.list.getData() ?? [];
        }

        if (intent?.reviewId) {
          await utils.domain.review.get.invalidate({ id: intent.reviewId });
        } else if (selectedReviewId) {
          await utils.domain.review.get.invalidate({ id: selectedReviewId });
        }

        if (intent) {
          const resolution = resolvePostDecisionSelection({
            freshReviews: freshList,
            decidedReviewId: intent.reviewId,
            reviewerUserId: meQuery.data?.id,
            advanceToNext: intent.advance,
            decisionSelectionGen: intent.selectionGen,
            currentSelectionGen: selectionGenRef.current,
          });

          if (resolution.reason === "advanced" && resolution.nextReviewId !== null) {
            selectionGenRef.current += 1;
            setSelectedReviewId(resolution.nextReviewId);
            setComment("");
            setReassignNotice("");
            setNewReviewerId(undefined);
            setQueueFeedback({
              kind: "advanced",
              message: "تم اعتماد المراجعة بنجاح والانتقال تلقائيًا إلى المراجعة المعلقة التالية.",
            });
          } else if (resolution.reason === "queue_completed") {
            setQueueFeedback({
              kind: "completed",
              message: "أحسنت! أُنجزت جميع المراجعات المعلقة المسندة إليك في قائمة القرار.",
            });
          }
        }
      } finally {
        decisionInFlightRef.current = false;
      }
    },
    onError: () => {
      pendingAdvanceRef.current = null;
      decisionInFlightRef.current = false;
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

  const allReviews = reviewsQuery.data ?? [];

  const incoming = useMemo(
    () => allReviews.filter(review => review.reviewerUserId === meQuery.data?.id),
    [allReviews, meQuery.data?.id],
  );
  const outgoing = useMemo(
    () => allReviews.filter(review => review.requestedByUserId === meQuery.data?.id),
    [allReviews, meQuery.data?.id],
  );
  const schoolSupervised = useMemo(
    () =>
      allReviews.filter(
        review =>
          review.reviewerUserId !== meQuery.data?.id &&
          review.requestedByUserId !== meQuery.data?.id,
      ),
    [allReviews, meQuery.data?.id],
  );

  const pendingForMeCount = useMemo(
    () => countPendingReviews(allReviews, meQuery.data?.id),
    [allReviews, meQuery.data?.id],
  );

  const nextPendingAfterSelectedId = useMemo(
    () => selectNextPendingReviewId(allReviews, selectedReviewId, meQuery.data?.id),
    [allReviews, selectedReviewId, meQuery.data?.id],
  );

  // Auto-select the first actionable review on load so the Master-Detail pane is immediately helpful
  useEffect(() => {
    if (selectedReviewId !== undefined || allReviews.length === 0) return;
    const firstPending = selectNextPendingReviewId(allReviews, null, meQuery.data?.id);
    setSelectedReviewId(firstPending ?? allReviews[0]?.id);
  }, [allReviews, meQuery.data?.id, selectedReviewId]);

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

  const selectReview = (reviewId: number, scrollDetailIntoView = false) => {
    selectionGenRef.current += 1;
    setSelectedReviewId(reviewId);
    setComment("");
    setDecisionNote("");
    setReassignNotice("");
    setNewReviewerId(undefined);
    setQueueFeedback(null);
    addComment.reset();
    if (!decisionInFlightRef.current) {
      decide.reset();
    }
    reassign.reset();
    if (scrollDetailIntoView && typeof window !== "undefined" && window.innerWidth < 1024) {
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      detailPaneRef.current?.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  };

  const handleDecision = (
    decision: "approved" | "changes_requested" | "rejected",
    advanceToNext: boolean,
  ) => {
    if (!selectedReviewId || decide.isPending || decisionInFlightRef.current) return;
    decisionInFlightRef.current = true;
    pendingAdvanceRef.current = {
      reviewId: selectedReviewId,
      advance: advanceToNext,
      selectionGen: selectionGenRef.current,
    };
    decide.mutate({
      reviewId: selectedReviewId,
      decision,
      note: decisionNote.trim() || undefined,
    });
  };

  const renderCard = (
    review: NonNullable<typeof reviewsQuery.data>[number],
    direction: "incoming" | "outgoing" | "school",
  ) => {
    const isSelected = selectedReviewId === review.id;
    return (
      <button
        key={review.id}
        type="button"
        aria-current={isSelected ? "true" : undefined}
        data-testid={`review-queue-item-${review.id}`}
        onClick={() => selectReview(review.id, true)}
        className={`w-full rounded-2xl border p-3.5 text-right shadow-xs transition motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
          isSelected
            ? "border-[#0D5C46] bg-emerald-50/45 ring-1 ring-[#0D5C46]/25 shadow-sm"
            : "border-slate-200 bg-white hover:border-[#0D5C46]/40 hover:bg-slate-50/60"
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold leading-snug text-slate-950 [overflow-wrap:anywhere]">
              {review.workTitle}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-bold tabular-nums text-slate-700">
                نسخة {review.versionNumber} (#{review.workVersionId})
              </span>
              <span className="text-slate-500">
                {direction === "incoming"
                  ? "وصلت إليك"
                  : direction === "outgoing"
                    ? "أرسلتها للمراجعة"
                    : "إشراف إدارة المدرسة"}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-slate-600 [overflow-wrap:anywhere]">
              مقدم الطلب: {review.requestedByName || `مستخدم #${review.requestedByUserId}`} · المراجع:{" "}
              {review.reviewerName || `مستخدم #${review.reviewerUserId}`}
            </p>
            {review.decisionNote && review.decisionNote.trim().length > 0 && (
              <p className="mt-2 line-clamp-2 rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700">
                ملاحظة القرار: {review.decisionNote}
              </p>
            )}
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${statusClass[review.status]}`}>
            {statusLabel[review.status]}
          </span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {new Date(review.updatedAt).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })}
          </span>
          {isSelected && (
            <span className="text-[10px] font-extrabold text-[#0D5C46]">محددة للمعاينة</span>
          )}
        </div>
      </button>
    );
  };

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
  const canDecideCurrent = Boolean(
    reviewQuery.data &&
      reviewQuery.data.reviewerUserId === meQuery.data?.id &&
      reviewQuery.data.status === "pending",
  );

  const isInitialLoading = reviewsQuery.isLoading || meQuery.isLoading;
  const isDetailLoading = Boolean(selectedReviewId) && reviewQuery.isLoading;

  const criteriaSummaryCount =
    (reviewQuery.data?.report?.fields?.length ?? 0) +
    (reviewQuery.data?.portfolio?.entries?.length ?? 0);
  const evidenceSummaryCount = reviewQuery.data?.report?.evidence?.length ?? 0;

  const pendingIncomingOnly = useMemo(
    () => incoming.filter(item => item.status === "pending"),
    [incoming],
  );

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAF9] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
          <header className="mr-12 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between lg:mr-0">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#0D5C46]">المراجعات والاعتمادات</p>
              <h1
                className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                المراجعات
              </h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-7 text-slate-600">
                كل قرار وملاحظة قرار هنا مرتبطان بنسخة ثابتة من العمل؛ أي تعديل لاحق ينشئ نسخة جديدة مع بقاء القرار الأول محفوظًا على نسخته.
              </p>
            </div>
            {!isInitialLoading && allReviews.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-extrabold tabular-nums text-amber-900">
                  <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  بانتظار قراري: {pendingForMeCount}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold tabular-nums text-slate-700">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                  الإجمالي: {allReviews.length}
                </span>
              </div>
            )}
          </header>

          {/* Persistent live region outside skeleton containers for screen-reader announcements */}
          <p role="status" aria-live="polite" className="sr-only">
            {isInitialLoading
              ? "جاري تحميل قائمة المراجعات..."
              : isDetailLoading
                ? "جاري تحميل تفاصيل المراجعة المحددة..."
                : queueFeedback?.message ?? ""}
          </p>

          {/* Queue Advance / Completion Celebration Banner */}
          {queueFeedback && (
            <div
              role="status"
              aria-live="polite"
              data-testid={
                queueFeedback.kind === "completed"
                  ? "review-queue-completed-banner"
                  : "review-queue-advanced-banner"
              }
              className={`mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 shadow-xs ${
                queueFeedback.kind === "completed"
                  ? "border-emerald-300 bg-gradient-to-l from-emerald-50 via-teal-50/70 to-amber-50/40 text-emerald-950"
                  : "border-[#0D5C46]/30 bg-emerald-50/80 text-emerald-950"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {queueFeedback.kind === "completed" ? (
                  <PartyPopper className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                )}
                <div>
                  <p className="text-sm font-black">{queueFeedback.message}</p>
                  {queueFeedback.kind === "completed" && (
                    <p className="mt-0.5 text-xs text-emerald-900/80">
                      تبقى 0 مراجعات معلقة في قائمتك — يمكنك استعراض القرارات السابقة أو العودة لأعمالك.
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQueueFeedback(null)}
                className="min-h-10 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
              >
                إغلاق
              </button>
            </div>
          )}

          {/* Accessible Split-Pane Skeleton State */}
          {isInitialLoading && (
            <div
              aria-busy="true"
              aria-hidden="true"
              data-testid="reviews-loading-skeleton"
              className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(320px,390px)_minmax(0,1fr)]"
            >
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Skeleton className="h-9 w-20 rounded-xl bg-slate-200/80 motion-reduce:animate-none" />
                  <Skeleton className="h-9 w-28 rounded-xl bg-slate-200/80 motion-reduce:animate-none" />
                  <Skeleton className="h-9 w-20 rounded-xl bg-slate-200/80 motion-reduce:animate-none" />
                </div>
                {[0, 1, 2].map(idx => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <Skeleton className="h-4 w-3/4 bg-slate-200/80 motion-reduce:animate-none" />
                      <Skeleton className="h-5 w-16 rounded-full bg-amber-100/80 motion-reduce:animate-none" />
                    </div>
                    <Skeleton className="h-3.5 w-1/2 bg-slate-200/70 motion-reduce:animate-none" />
                    <Skeleton className="h-3 w-2/3 bg-slate-100 motion-reduce:animate-none" />
                  </div>
                ))}
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3.5 w-28 bg-emerald-100/80 motion-reduce:animate-none" />
                    <Skeleton className="h-6 w-2/3 bg-slate-200/85 motion-reduce:animate-none" />
                    <Skeleton className="h-3.5 w-4/5 bg-slate-200/70 motion-reduce:animate-none" />
                  </div>
                  <Skeleton className="h-7 w-24 rounded-full bg-amber-100/80 motion-reduce:animate-none" />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Skeleton className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
                  <Skeleton className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
                  <Skeleton className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
                </div>
                <Skeleton className="h-28 w-full rounded-xl bg-slate-100 motion-reduce:animate-none" />
                <div className="grid grid-cols-3 gap-2">
                  <Skeleton className="h-11 rounded-xl bg-emerald-100/80 motion-reduce:animate-none" />
                  <Skeleton className="h-11 rounded-xl bg-blue-100/80 motion-reduce:animate-none" />
                  <Skeleton className="h-11 rounded-xl bg-red-100/80 motion-reduce:animate-none" />
                </div>
              </div>
            </div>
          )}

          {reviewsQuery.error && (
            <div
              role="alert"
              className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800"
            >
              {reviewsQuery.error.message}
            </div>
          )}

          {reviewsQuery.data && reviewsQuery.data.length === 0 && (
            <section
              data-testid="reviews-empty-state"
              className="mt-8 rounded-3xl border border-dashed border-[#0D5C46]/25 bg-white px-6 py-14 text-center shadow-xs"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-[#0D5C46]">
                <MessageSquareText className="h-7 w-7" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-lg font-black text-slate-950">لا توجد مراجعات حاليًا</h2>
              <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-slate-600">
                أنشئ نسخة ثابتة من عمل مدرسي ثم أرسلها إلى مراجع مؤهل من المدرسة ليبدأ مسار الاعتماد الرسمي هنا.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/work"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#094534] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                >
                  فتح أعمالي وتقاريري
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  href="/evidence"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                >
                  مكتبة الشواهد والإنجاز
                </Link>
              </div>
            </section>
          )}

          {/* ═══ Responsive RTL Master-Detail Split Workbench ═══ */}
          {reviewsQuery.data && reviewsQuery.data.length > 0 && (
            <div
              data-testid="reviews-split-workbench"
              className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(320px,390px)_minmax(0,1fr)] lg:items-start"
            >
              {/* RIGHT PANE IN RTL: Review Queue Master List */}
              <aside
                aria-label="قائمة المراجعات"
                data-testid="reviews-master-queue"
                className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto overscroll-contain [scrollbar-gutter:stable] lg:pl-1"
              >
                {/* Queue Filter Bar */}
                <div
                  role="group"
                  aria-label="تصفية قائمة المراجعات"
                  className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-white p-2 shadow-xs"
                >
                  {(
                    [
                      { key: "all", label: "الكل", count: allReviews.length },
                      { key: "pending_me", label: "بانتظار قراري", count: pendingForMeCount },
                      { key: "incoming", label: "وصلت إليّ", count: incoming.length },
                      { key: "outgoing", label: "أرسلتها", count: outgoing.length },
                      ...(schoolSupervised.length > 0
                        ? [{ key: "school" as const, label: "إدارة المدرسة", count: schoolSupervised.length }]
                        : []),
                    ] as Array<{ key: QueueFilterKey; label: string; count: number }>
                  ).map(filterItem => {
                    const active = queueFilter === filterItem.key;
                    return (
                      <button
                        key={filterItem.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setQueueFilter(filterItem.key)}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold transition motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                          active
                            ? "bg-[#0D5C46] text-white shadow-xs"
                            : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        <span>{filterItem.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                            active ? "bg-white/20 text-white" : "bg-white text-slate-600"
                          }`}
                        >
                          {filterItem.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Filtered Queue Sections */}
                {queueFilter === "pending_me" && (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-xs font-black text-slate-900">بانتظار قراري</h2>
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold tabular-nums text-amber-900">
                        {pendingIncomingOnly.length}
                      </span>
                    </div>
                    {pendingIncomingOnly.length > 0 ? (
                      <div className="space-y-2.5">
                        {pendingIncomingOnly.map(review => renderCard(review, "incoming"))}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/50 p-6 text-center text-xs font-bold text-emerald-900">
                        لا توجد مراجعات معلقة بانتظار قرارك حاليًا.
                      </div>
                    )}
                  </section>
                )}

                {(queueFilter === "all" || queueFilter === "incoming") && (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-xs font-black text-slate-900">وصلت إليّ</h2>
                      <span className="rounded-full bg-slate-200/80 px-2.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-700">
                        {incoming.length}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {incoming.length > 0 ? (
                        incoming.map(review => renderCard(review, "incoming"))
                      ) : (
                        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-5 text-center text-xs text-slate-600">
                          لا توجد مراجعات واردة.
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {(queueFilter === "all" || queueFilter === "outgoing") && (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-xs font-black text-slate-900">أرسلتها</h2>
                      <span className="rounded-full bg-slate-200/80 px-2.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-700">
                        {outgoing.length}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {outgoing.length > 0 ? (
                        outgoing.map(review => renderCard(review, "outgoing"))
                      ) : (
                        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-5 text-center text-xs text-slate-600">
                          لم ترسل أي نسخة للمراجعة بعد.
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {(queueFilter === "all" || queueFilter === "school") && schoolSupervised.length > 0 && (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-xs font-black text-slate-900">
                        مراجعات المدرسة (متابعة وتفويض الإدارة)
                      </h2>
                      <span className="rounded-full bg-slate-200/80 px-2.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-700">
                        {schoolSupervised.length}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {schoolSupervised.map(review => renderCard(review, "school"))}
                    </div>
                  </section>
                )}
              </aside>

              {/* LEFT PANE IN RTL: Full Review Details & Decision Workbench */}
              <section
                ref={detailPaneRef}
                aria-label="تفاصيل المراجعة"
                data-testid="reviews-detail-pane"
                aria-busy={isDetailLoading ? "true" : undefined}
                className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
              >
                {!selectedReviewId && (
                  <div className="py-16 text-center">
                    <FileCheck2 className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
                    <h2 className="mt-3 text-base font-bold text-slate-900">
                      اختر مراجعة من القائمة لعرض تفاصيلها
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      تظهر هنا تفاصيل النسخة الثابتة، ملخص المعايير والشواهد، وشريط القرار السريع.
                    </p>
                  </div>
                )}

                {isDetailLoading && (
                  <div aria-hidden="true" data-testid="review-detail-skeleton" className="space-y-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-3.5 w-28 bg-emerald-100/80 motion-reduce:animate-none" />
                        <Skeleton className="h-6 w-3/4 bg-slate-200/85 motion-reduce:animate-none" />
                        <Skeleton className="h-3.5 w-full bg-slate-200/70 motion-reduce:animate-none" />
                      </div>
                      <Skeleton className="h-7 w-24 rounded-full bg-amber-100/80 motion-reduce:animate-none" />
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <Skeleton className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
                      <Skeleton className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
                      <Skeleton className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
                    </div>
                    <Skeleton className="h-32 w-full rounded-xl bg-slate-100 motion-reduce:animate-none" />
                  </div>
                )}

                {reviewQuery.error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
                  >
                    تعذر عرض هذه المراجعة ({reviewQuery.error.message}). قد تكون حُوّلت إلى مراجع آخر أو تغيرت صلاحية الوصول إليها.
                  </div>
                )}

                {reviewQuery.data && (
                  <>
                    {/* Detail Header + Immutable Version Badge */}
                    <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-[#0D5C46]">تفاصيل المراجعة</span>
                          <span
                            data-testid="review-version-badge"
                            className="inline-flex items-center gap-1 rounded-full border border-[#0D5C46]/25 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums text-[#0D5C46]"
                          >
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            نسخة ثابتة #{reviewQuery.data.versionNumber} · معرّف #{reviewQuery.data.workVersionId}
                          </span>
                        </div>
                        <h2 className="mt-1.5 text-lg font-black leading-snug text-slate-950 [overflow-wrap:anywhere]">
                          {reviewQuery.data.workTitle}
                        </h2>
                        <p className="mt-1 text-xs leading-6 text-slate-600">
                          مقدم الطلب:{" "}
                          <strong className="text-slate-900">
                            {reviewQuery.data.requestedByName || `مستخدم #${reviewQuery.data.requestedByUserId}`}
                          </strong>{" "}
                          · المراجع المعيّن:{" "}
                          <strong className="text-slate-900">
                            {reviewQuery.data.reviewerName || `مستخدم #${reviewQuery.data.reviewerUserId}`}
                          </strong>
                        </p>
                      </div>
                      <span
                        className={`self-start rounded-full px-3 py-1.5 text-[11px] font-bold ${statusClass[reviewQuery.data.status]}`}
                      >
                        {statusLabel[reviewQuery.data.status]}
                      </span>
                    </div>

                    {/* Criteria & Evidence Quick Summary Strip */}
                    <div
                      data-testid="review-criteria-summary"
                      className="mt-4 grid grid-cols-3 gap-2.5 text-center sm:text-right"
                    >
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <p className="text-[11px] font-bold text-slate-500">البنود / الحقول</p>
                        <p className="mt-0.5 text-base font-black tabular-nums text-slate-950">
                          {criteriaSummaryCount}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <p className="text-[11px] font-bold text-slate-500">الشواهد المرفقة</p>
                        <p className="mt-0.5 text-base font-black tabular-nums text-[#0D5C46]">
                          {evidenceSummaryCount}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                        <p className="text-[11px] font-bold text-slate-500">التعليقات</p>
                        <p className="mt-0.5 text-base font-black tabular-nums text-slate-950">
                          {reviewQuery.data.comments.length}
                        </p>
                      </div>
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
                            <AlertCircle className="h-4 w-4 shrink-0 text-slate-800" aria-hidden="true" />
                            <h3 className="text-sm font-black text-slate-950">
                              قرار المراجعة وملاحظة القرار — {statusLabel[reviewQuery.data.status]}
                            </h3>
                          </div>
                          {reviewQuery.data.decidedAt && (
                            <span className="text-[11px] font-semibold text-slate-600">
                              تاريخ القرار:{" "}
                              {new Date(reviewQuery.data.decidedAt).toLocaleString("ar-SA", {
                                timeZone: "Asia/Riyadh",
                              })}
                            </span>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold text-slate-700">
                          <span className="rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1 tabular-nums">
                            النسخة الثابتة: #{reviewQuery.data.versionNumber} (معرّف #{reviewQuery.data.workVersionId})
                          </span>
                          <span className="rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1">
                            مرجع البند: {clauseRef}
                          </span>
                          <span className="rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1">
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
                            يبقى هذا القرار مثبتًا على النسخة الثابتة #{reviewQuery.data.versionNumber} (معرّف #
                            {reviewQuery.data.workVersionId}) دون تعديل عند تقديم نسخة لاحقة.
                          </p>
                          {(reviewQuery.data.status === "changes_requested" ||
                            reviewQuery.data.status === "rejected") &&
                            isAuthorOrRequester && (
                              <Link
                                href={revisionHref}
                                data-testid="review-submit-revision-link"
                                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-bold text-white hover:bg-[#094534] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                              >
                                <FileEdit className="h-4 w-4" aria-hidden="true" />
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
                                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                              >
                                {archiveApprovedWork.isPending ? (
                                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Archive className="h-4 w-4" aria-hidden="true" />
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
                                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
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

                    {/* Sent Report Content */}
                    {reviewQuery.data.report && (
                      <section
                        aria-label="محتوى النسخة المرسلة"
                        className="mt-5 space-y-4 border-t border-slate-100 pt-5"
                      >
                        <h3 className="font-bold text-slate-900">محتوى النسخة المرسلة</h3>
                        {reviewQuery.data.report.fields.map(field => (
                          <div key={field.key} className="rounded-xl border border-slate-100 bg-slate-50/50 p-3">
                            <h4 className="text-xs font-bold text-slate-600">{field.label}</h4>
                            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-7 text-slate-900">
                              {field.value}
                            </p>
                          </div>
                        ))}
                        {reviewQuery.data.report.evidence.length > 0 && (
                          <div>
                            <h4 className="text-xs font-bold text-slate-600">
                              الشواهد المختارة في هذه النسخة
                            </h4>
                            <ul className="mt-2 space-y-2 text-sm leading-6">
                              {reviewQuery.data.report.evidence.map((asset, index) => (
                                <li
                                  key={index}
                                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                                >
                                  <div className="font-bold text-slate-900">
                                    {asset.title}
                                    {asset.caption && (
                                      <span className="font-normal text-slate-600"> — {asset.caption}</span>
                                    )}
                                  </div>
                                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                                    <span className="rounded bg-slate-200 px-2 py-0.5 text-slate-800">
                                      {asset.roleLabel || formatWorkAssetRoleAr(asset.role)}
                                    </span>
                                    {asset.scanStatusLabel && (
                                      <span className="rounded bg-cyan-50 px-2 py-0.5 text-cyan-800">
                                        {asset.scanStatusLabel}
                                      </span>
                                    )}
                                    <span
                                      className={`rounded px-2 py-0.5 ${
                                        asset.verificationStatus === "verified"
                                          ? "bg-emerald-50 text-emerald-800"
                                          : asset.verificationStatus === "rejected_relevance"
                                            ? "bg-red-50 text-red-800"
                                            : "bg-amber-50 text-amber-900"
                                      }`}
                                    >
                                      {asset.verificationStatusLabel ||
                                        formatVerificationStatusAr(
                                          asset.verificationStatus,
                                          asset.verifiedByName,
                                        )}
                                    </span>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {canDecideCurrent && (workAssetsQuery.data?.assets?.length ?? 0) > 0 && (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                            <h4 className="text-xs font-bold text-slate-900">
                              التحقق البشري من الشواهد المرتبطة بالعمل
                            </h4>
                            <div className="mt-2 space-y-2">
                              {(workAssetsQuery.data?.assets ?? []).map(asset => (
                                <div
                                  key={`${asset.id}-${asset.role}`}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="font-bold text-slate-900">{asset.title}</p>
                                    <p className="text-[11px] text-slate-600">
                                      {formatWorkAssetRoleAr(asset.role)} ·{" "}
                                      {formatScanStatusAr(asset.scanStatus, asset.kind)} ·{" "}
                                      {formatVerificationStatusAr(
                                        asset.verificationStatus,
                                        asset.verifiedByName,
                                      )}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    <button
                                      type="button"
                                      disabled={verifyWorkAsset.isPending}
                                      onClick={() =>
                                        verifyWorkAsset.mutate({
                                          workItemId: reviewQuery.data!.workId,
                                          assetId: asset.id,
                                          decision: "verified",
                                        })
                                      }
                                      className="min-h-9 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                                    >
                                      توثيق الشاهد
                                    </button>
                                    <button
                                      type="button"
                                      disabled={verifyWorkAsset.isPending}
                                      onClick={() =>
                                        verifyWorkAsset.mutate({
                                          workItemId: reviewQuery.data!.workId,
                                          assetId: asset.id,
                                          decision: "rejected_relevance",
                                          note: "غير ذي صلة بموضوع العمل",
                                        })
                                      }
                                      className="min-h-9 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                                    >
                                      رفض لعدم الصلة
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                            {verifyWorkAsset.error && (
                              <p role="alert" className="mt-2 text-xs text-red-700">
                                {verifyWorkAsset.error.message}
                              </p>
                            )}
                          </div>
                        )}
                      </section>
                    )}

                    <div className="mt-4">
                      <PrincipalPreReviewPanel
                        workTitle={reviewQuery.data.workTitle ?? `عمل #${reviewQuery.data.workId}`}
                        workType="evidence"
                        contentSummary={
                          reviewQuery.data.portfolio?.introduction ||
                          reviewQuery.data.workTitle ||
                          "شاهد مقدم للمراجعة"
                        }
                        onUseNote={note => setDecisionNote(note)}
                      />
                    </div>

                    {reviewQuery.data.portfolio && (
                      <section
                        aria-label="محتوى ملف الإنجاز المرسل"
                        className="mt-5 space-y-3 border-t border-slate-100 pt-5"
                      >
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

                    {/* Comments Thread */}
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
                        <input
                          value={comment}
                          onChange={event => setComment(event.target.value)}
                          maxLength={4000}
                          aria-label="أضف تعليقًا على النسخة"
                          placeholder="أضف تعليقًا على النسخة..."
                          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#0D5C46] focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            comment.trim() &&
                            addComment.mutate({ reviewId: selectedReviewId!, content: comment.trim() })
                          }
                          disabled={!comment.trim() || addComment.isPending}
                          className="min-h-11 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#094534] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                        >
                          إرسال
                        </button>
                      </div>
                      {addComment.error && (
                        <p role="alert" className="mt-2 text-xs text-red-700">
                          {addComment.error.message}
                        </p>
                      )}
                    </div>

                    {/* Reassign Reviewer Panel */}
                    {reviewQuery.data.canReassign && reviewQuery.data.status === "pending" && (
                      <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <UserCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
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
                            className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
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
                              if (!newReviewerId || !selectedReviewId) return;
                              setReassignNotice("");
                              reassign.mutate({ reviewId: selectedReviewId, reviewerUserId: newReviewerId });
                            }}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#094534] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                          >
                            {reassign.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <UserCheck className="h-4 w-4" aria-hidden="true" />
                            )}
                            تحويل المراجعة
                          </button>
                        </div>
                        {eligibleReviewersQuery.data && availableSubstituteReviewers.length === 0 && (
                          <p className="mt-2 text-xs text-slate-600">
                            لا يوجد مراجع بديل آخر مؤهل حاليًا في المدرسة (يُستثنى معدّ النسخة ومقدم الطلب والمراجع الحالي منعًا للمراجعة الذاتية).
                          </p>
                        )}
                        {reassignNotice && (
                          <p role="status" className="mt-2 text-xs font-bold text-emerald-800">
                            {reassignNotice}
                          </p>
                        )}
                        {reassign.error && (
                          <p role="alert" className="mt-2 text-xs text-red-700">
                            {reassign.error.message}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Decision Toolbar with 1-Click «اعتماد والتالي» */}
                    {canDecideCurrent && (
                      <div
                        data-testid="review-decision-toolbar"
                        className="mt-6 rounded-2xl border border-[#0D5C46]/25 bg-emerald-50/35 p-4 sm:p-5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-black text-slate-950">قرار المراجع</h3>
                          <span className="text-[11px] font-bold text-[#0D5C46]">
                            {nextPendingAfterSelectedId !== null
                              ? `يتبقى ${Math.max(1, pendingForMeCount - 1)} مراجعة معلقة تالية بعد هذه`
                              : "آخر مراجعة معلقة في قائمتك"}
                          </span>
                        </div>
                        <textarea
                          value={decisionNote}
                          onChange={event => setDecisionNote(event.target.value)}
                          rows={3}
                          maxLength={4000}
                          aria-label="ملاحظة القرار"
                          placeholder="ملاحظة القرار (تظهر مباشرة للكاتب والمراجع حتى دون تعليقات)"
                          className="mt-3 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#0D5C46] focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                        />

                        {/* Primary 1-Click Approve & Next CTA + Explicit Single-Action Decisions */}
                        <div className="mt-3 space-y-2.5">
                          <div className="grid gap-2 sm:grid-cols-3">
                            <button
                              type="button"
                              onClick={() => handleDecision("approved", false)}
                              disabled={decide.isPending}
                              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                            >
                              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                              اعتماد
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDecision("changes_requested", false)}
                              disabled={decide.isPending}
                              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                            >
                              <RefreshCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                              طلب تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDecision("rejected", false)}
                              disabled={decide.isPending}
                              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                            >
                              <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                              رفض
                            </button>
                          </div>

                          <button
                            type="button"
                            data-testid="review-approve-and-next-btn"
                            onClick={() => handleDecision("approved", true)}
                            disabled={decide.isPending}
                            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#C8A24A]/50 bg-[#0D5C46] px-4 py-2.5 text-sm font-black text-white shadow-sm hover:bg-[#094534] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] focus-visible:ring-offset-2"
                          >
                            {decide.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <Sparkles className="h-4 w-4 shrink-0 text-[#E5C97B]" aria-hidden="true" />
                            )}
                            <span>اعتماد والتالي</span>
                            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                          </button>
                        </div>

                        {decide.error && (
                          <p role="alert" className="mt-3 text-xs font-semibold text-red-700">
                            {decide.error.message}
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

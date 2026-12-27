import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  FileWarning,
  Inbox,
  RefreshCw,
  Search,
  UploadCloud,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  LIFECYCLE_STATUS_META,
  computeInboxRowsAndCounters,
  filterInboxRows,
  type CriterionDataLike,
  type CriterionLike,
  type InboxFilterBucket,
} from "./evidence-lifecycle";
import type { SyncOutboxEntry } from "./evidence-sync-outbox";

export interface InboxPendingItem {
  id: string;
  fileName: string;
  status: string;
  analyzing?: boolean;
  persisted?: boolean;
  reason?: string;
  criterionId?: string;
  subEvidenceId?: string;
  isDuplicate?: boolean;
  isInaccessible?: boolean;
}

export interface EvidenceInboxPanelProps {
  allCriteria: readonly CriterionLike[];
  criteriaData: Record<string, CriterionDataLike>;
  pendingItems: readonly InboxPendingItem[];
  outboxEntries: readonly SyncOutboxEntry[];
  isRetryingOutboxId: string | null;
  onRetryOutboxItem: (outboxId: string) => void;
  onRetryAllFailed: () => void;
  onOpenCriterion: (criterionId: string, subEvidenceId?: string, evidenceId?: string) => void;
  onTriggerUpload: () => void;
}

type InboxFilter = InboxFilterBucket;

export function EvidenceInboxPanel({
  allCriteria,
  criteriaData,
  pendingItems,
  outboxEntries,
  isRetryingOutboxId,
  onRetryOutboxItem,
  onRetryAllFailed,
  onOpenCriterion,
  onTriggerUpload,
}: EvidenceInboxPanelProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [criterionFilter, setCriterionFilter] = useState<string>("all");

  const { rows, counts } = useMemo(
    () =>
      computeInboxRowsAndCounters({
        allCriteria,
        criteriaData,
        pendingItems,
        outboxEntries,
      }),
    [allCriteria, criteriaData, pendingItems, outboxEntries],
  );

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return filterInboxRows(rows, filter).filter(r => {
      if (criterionFilter !== "all" && r.criterionId !== criterionFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.fileName.toLowerCase().includes(q) ||
        r.criterionTitle.toLowerCase().includes(q) ||
        r.subject.toLowerCase().includes(q) ||
        r.date.toLowerCase().includes(q) ||
        r.eventTitle.toLowerCase().includes(q) ||
        LIFECYCLE_STATUS_META[r.lifecycleStatus].labelAr.toLowerCase().includes(q)
      );
    });
  }, [criterionFilter, filter, query, rows]);

  const failedOutboxCount = outboxEntries.filter(e => e.status === "failed").length;

  return (
    <Card data-testid="evidence-inbox-panel" className="mb-4 border-teal-200/70 bg-card shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
              <Inbox className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm sm:text-base font-extrabold">وارد الشواهد الخاص بك</CardTitle>
              <p className="text-[11px] text-muted-foreground">
                يعرض الملفات غير المصنّفة، والمحفوظة محليًا على الجهاز فقط، والفاشلة، والجاهزة — مع إعادة محاولة كل ملف فاشل منفردًا.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {failedOutboxCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="min-h-[40px] gap-1.5 text-xs"
                onClick={onRetryAllFailed}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                إعادة محاولة الفاشل ({failedOutboxCount})
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-[40px] gap-1.5 border-teal-300 text-teal-800 hover:bg-teal-50 text-xs"
              onClick={onTriggerUpload}
            >
              <UploadCloud className="h-3.5 w-3.5" />
              إضافة ملف إلى الوارد
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {/* Search & Criterion Filter */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="ابحث بالحدث، المادة، التاريخ، اسم الملف، البند أو الحالة..."
              aria-label="بحث في وارد الشواهد"
              className="min-h-[44px] w-full rounded-xl border border-border bg-background pr-9 pl-9 text-xs sm:text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
            {query && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setQuery("")}
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <select
            aria-label="تصفية حسب المعيار"
            value={criterionFilter}
            onChange={e => setCriterionFilter(e.target.value)}
            className="min-h-[44px] rounded-xl border border-border bg-background px-3 text-xs sm:text-sm focus:border-teal-500 focus:outline-none"
          >
            <option value="all">كل المعايير ({rows.length})</option>
            {allCriteria.map((c, idx) => (
              <option key={c.id} value={c.id}>
                {idx + 1}. {c.title}
              </option>
            ))}
          </select>
        </div>

        {/* Status Filter Chips */}
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="تصفية حالة وارد الشواهد">
          {(
            [
              { id: "all", label: `الكل (${counts.all})` },
              { id: "unassigned", label: `بانتظار التصنيف (${counts.unassigned})` },
              { id: "failed", label: `فاشل / محجوب (${counts.failed})` },
              { id: "device_only", label: `على هذا الجهاز فقط (${counts.device_only})` },
              { id: "supporting_only", label: `مادة مساندة (${counts.supporting_only})` },
              { id: "ready", label: `جاهز للعرض (${counts.ready})` },
              ...(counts.withdrawn > 0 ? [{ id: "withdrawn" as const, label: `مسحوب (${counts.withdrawn})` }] : []),
            ] as const
          ).map(chip => (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={filter === chip.id}
              onClick={() => setFilter(chip.id)}
              className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                filter === chip.id
                  ? "border-teal-700 bg-teal-700 text-white"
                  : "border-border bg-muted/40 text-foreground hover:bg-muted"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* List */}
        {filteredRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            {rows.length === 0
              ? "وارد الشواهد فارغ حاليًا. ابدأ بإضافة ملف أو توثيق عمل نفّذته أو فكرة للتطبيق."
              : "لا توجد عناصر مطابقة للبحث أو الفلتر المحدد."}
          </div>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto pl-1">
            {filteredRows.slice(0, 40).map(row => {
              const statusMeta = LIFECYCLE_STATUS_META[row.lifecycleStatus];
              return (
                <div
                  key={row.rowKey}
                  className="flex flex-col gap-2 rounded-xl border border-border/70 bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.bucket === "failed" ? (
                        <FileWarning className="h-4 w-4 shrink-0 text-red-600" />
                      ) : row.bucket === "device_only" ? (
                        <CloudOff className="h-4 w-4 shrink-0 text-amber-600" />
                      ) : row.bucket === "ready" ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-blue-600" />
                      )}
                      <span className="min-w-0 break-words [overflow-wrap:anywhere] text-xs sm:text-sm font-bold text-foreground">
                        {row.fileName ? <span dir="auto">{row.fileName}</span> : row.title}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          statusMeta.tone === "danger"
                            ? "border-red-300 bg-red-50 text-red-800"
                            : statusMeta.tone === "warn"
                              ? "border-amber-300 bg-amber-50 text-amber-900"
                              : statusMeta.tone === "success"
                                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                : "border-slate-300 bg-slate-50 text-slate-700"
                        }`}
                      >
                        {statusMeta.labelAr}
                      </Badge>
                      {row.maturityLabels.map(lbl => (
                        <Badge key={lbl} variant="secondary" className="text-[10px]">
                          {lbl}
                        </Badge>
                      ))}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {row.criterionTitle}
                      {row.date ? ` · ${row.date}` : ""}
                      {row.subject ? ` · ${row.subject}` : ""}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">{row.nextActionAr}</p>
                    {row.lastError && (
                      <p className="text-[11px] font-medium text-red-700">سبب التعذر: {row.lastError}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {row.outboxId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isRetryingOutboxId === row.outboxId}
                        onClick={() => onRetryOutboxItem(row.outboxId!)}
                        className="min-h-[38px] gap-1 border-red-300 text-red-700 hover:bg-red-50 text-xs"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isRetryingOutboxId === row.outboxId ? "animate-spin" : ""}`}
                        />
                        إعادة محاولة هذا الملف
                      </Button>
                    )}
                    {row.criterionId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          onOpenCriterion(row.criterionId!, row.subEvidenceId ?? undefined, row.evidenceId ?? undefined)
                        }
                        className="min-h-[38px] text-xs text-teal-800 hover:bg-teal-50"
                      >
                        فتح البند
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

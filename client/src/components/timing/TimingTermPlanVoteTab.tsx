/**
 * Tab 6 — خطة الفصل وتصويت المنسوبين QR (`C-06`)
 * - Staff QR poll builder (`createStaffPoll`)
 * - Live QR code + `/p/staff-vote/:token` link copy & open link
 * - Live vote tally progress bars + close poll action
 * - Consolidated Term Plan PDF export (`خطة الفصل المجمّعة PDF`)
 */
import { useMemo, useState } from "react";
import {
  BarChart3,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Plus,
  QrCode,
  Trash2,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  STAFF_POLL_CATEGORIES,
  type StaffPollCategory,
} from "@shared/sch-timing-contracts";
import { generateQRDataURL } from "@/lib/qr-utils";
import {
  STAFF_POLL_CATEGORY_LABELS_AR,
  buildPublicPathUrl,
  formatTimingCount,
  formatTimingNumber,
  formatTimingText,
} from "./timing-formatters";
import type { TimingStaffPollView } from "./timing-ui-types";

export interface TimingTermPlanVoteTabProps {
  polls: TimingStaffPollView[];
  numeralMode: NumeralMode;
  isCreatingPoll?: boolean;
  closingPollId?: number | null;
  isExportingTermPlanPdf?: boolean;
  onCreatePoll: (input: {
    titleAr: string;
    descriptionAr?: string;
    category: StaffPollCategory;
    options: Array<{ id: string; labelAr: string }>;
    closesAtIso?: string;
  }) => void | Promise<void>;
  onClosePoll: (pollId: number) => void | Promise<void>;
  onExportConsolidatedTermPlanPdf: () => void | Promise<void>;
}

export function TimingTermPlanVoteTab({
  polls,
  numeralMode,
  isCreatingPoll = false,
  closingPollId = null,
  isExportingTermPlanPdf = false,
  onCreatePoll,
  onClosePoll,
  onExportConsolidatedTermPlanPdf,
}: TimingTermPlanVoteTabProps) {
  const [titleAr, setTitleAr] = useState("تصويت المنسوبين لاعتماد خطة الفصل الدراسي الأول ١٤٤٨هـ");
  const [descriptionAr, setDescriptionAr] = useState(
    "يرجى التصويت لاختيار التوقيت الأنسب للأنشطة المصاحبة والمجتمعات المهنية.",
  );
  const [category, setCategory] = useState<StaffPollCategory>("term_plan");
  const [optionLabels, setOptionLabels] = useState<string[]>([
    "تخصيص الحصة السادسة يوم الثلاثاء للأنشطة",
    "تخصيص يوم الخميس للمجتمعات المهنية",
    "الدمج المرن حسب جدول كل مرحلة",
  ]);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const pollQrMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const poll of polls) {
      try {
        map.set(poll.id, generateQRDataURL(buildPublicPathUrl(`/p/staff-vote/${poll.token}`), 4));
      } catch {
        // Safe SSR/fallback skip
      }
    }
    return map;
  }, [polls]);

  const handleCopyPollUrl = async (token: string) => {
    const fullUrl = buildPublicPathUrl(`/p/staff-vote/${token}`);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setCopiedToken(token);
      setTimeout(() => setCopiedToken((cur) => (cur === token ? null : cur)), 2000);
    } catch {
      // Safe fallback
    }
  };

  const handleAddOption = () => {
    if (optionLabels.length >= 8) return;
    setOptionLabels((prev) => [...prev, `خيار جديد ${prev.length + 1}`]);
  };

  const handleSubmitPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = optionLabels.map((o) => o.trim()).filter(Boolean);
    if (!titleAr.trim() || cleaned.length < 2) return;
    await onCreatePoll({
      titleAr: titleAr.trim(),
      descriptionAr: descriptionAr.trim() || undefined,
      category,
      options: cleaned.map((labelAr, idx) => ({
        id: `opt-${idx + 1}`,
        labelAr,
      })),
    });
  };

  return (
    <div className="space-y-6" data-testid="timing-term-vote-tab">
      {/* Consolidated Term Plan PDF Export Banner (`C-06`) */}
      <section className="rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46]/10 via-white to-amber-50/40 p-5 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-black text-slate-950">
              خطة الفصل الدراسي المجمّعة وتصويت المنسوبين عبر QR (C-06)
            </h2>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              تجمع خطة الفصل المجمّعة الجدول المعتمد، شهادة العدالة، ملفات الجرس، المناوبات، ونتائج تصويت المنسوبين في وثيقة PDF عربية مستقلة جاهزة للطباعة والاعتماد.
            </p>
          </div>
          <button
            type="button"
            disabled={isExportingTermPlanPdf}
            data-testid="export-term-plan-pdf-btn"
            onClick={() => void onExportConsolidatedTermPlanPdf()}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
          >
            <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isExportingTermPlanPdf ? "جارٍ تجهيز PDF..." : "تصدير خطة الفصل المجمّعة PDF"}
          </button>
        </div>
      </section>

      {/* Staff QR Poll Builder */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
          <h3 className="text-sm font-black text-slate-950">إنشاء تصويت QR فوري للمنسوبين (بلا تسجيل دخول)</h3>
        </div>

        <form onSubmit={handleSubmitPoll} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="block text-xs font-bold text-slate-700 md:col-span-2">
              عنوان الاستطلاع / القرار
              <input
                type="text"
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                required
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              التصنيف
              <select
                aria-label="تصنيف الاستطلاع"
                value={category}
                onChange={(e) => setCategory(e.target.value as StaffPollCategory)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                {STAFF_POLL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {STAFF_POLL_CATEGORY_LABELS_AR[cat]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-xs font-bold text-slate-700">
            وصف مختصر للمنسوبين (اختياري)
            <input
              type="text"
              value={descriptionAr}
              onChange={(e) => setDescriptionAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-slate-800">خيارات التصويت (خياران فأكثر)</span>
              <button
                type="button"
                onClick={handleAddOption}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#0D5C46] bg-emerald-50 px-2.5 text-[11px] font-black text-[#0D5C46]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                إضافة خيار
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {optionLabels.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={opt}
                    aria-label={`خيار التصويت ${idx + 1}`}
                    onChange={(e) =>
                      setOptionLabels((prev) =>
                        prev.map((item, i) => (i === idx ? e.target.value : item)),
                      )
                    }
                    required
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                  {optionLabels.length > 2 && (
                    <button
                      type="button"
                      aria-label={`حذف الخيار ${idx + 1}`}
                      onClick={() => setOptionLabels((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex min-h-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={isCreatingPoll}
            data-testid="create-staff-poll-btn"
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
          >
            <QrCode className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isCreatingPoll ? "جارٍ الإنشاء..." : "إنشاء التصويت وتوليد رابط ورمز QR"}
          </button>
        </form>
      </section>

      {/* Active & Past Staff Polls with Live Tally & QR Code */}
      <section className="space-y-4" data-testid="staff-polls-list">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-950">
            استطلاعات المنسوبين والنتائج الحية ({formatTimingCount(polls.length, "poll", numeralMode)})
          </h3>
        </div>

        {polls.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-600">
            لا توجد استطلاعات منسوبين بعد. أنشئ استطلاعًا أعلاه للحصول على رابط تصويت QR فوري (`/p/staff-vote/:token`).
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {polls.map((poll) => {
              const votePath = `/p/staff-vote/${poll.token}`;
              const qrUrl = pollQrMap.get(poll.id);
              return (
                <article
                  key={poll.id}
                  data-testid={`staff-poll-card-${poll.id}`}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                            poll.status === "open"
                              ? "bg-emerald-100 text-emerald-900"
                              : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {poll.status === "open" ? "مفتوح للتصويت" : "مغلق"}
                        </span>
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-950">
                          {STAFF_POLL_CATEGORY_LABELS_AR[poll.category]}
                        </span>
                      </div>
                      <h4 className="text-sm font-black text-slate-950">
                        {formatTimingText(poll.titleAr, numeralMode)}
                      </h4>
                      {poll.descriptionAr && (
                        <p className="text-xs text-slate-600">{poll.descriptionAr}</p>
                      )}
                    </div>

                    {qrUrl && (
                      <img
                        src={qrUrl}
                        alt={`رمز QR للتصويت: ${poll.titleAr}`}
                        className="h-20 w-20 shrink-0 rounded-xl border border-slate-200 bg-white p-1"
                      />
                    )}
                  </div>

                  {/* Live Tally Bars */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <BarChart3 className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                        النتائج الحية
                      </span>
                      <span>{formatTimingCount(poll.totalVotes, "vote", numeralMode)}</span>
                    </div>
                    {poll.options.map((opt) => (
                      <div key={opt.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-slate-800">{opt.labelAr}</span>
                          <span className="shrink-0 font-black text-[#0D5C46] tabular-nums">
                            {formatTimingNumber(opt.voteCount, numeralMode)} ({formatTimingNumber(opt.percent, numeralMode)}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-[#0D5C46] transition-all"
                            style={{ width: `${Math.max(0, Math.min(100, opt.percent))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Share Actions */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <a
                      href={votePath}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`open-staff-vote-${poll.id}`}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                      فتح صفحة التصويت
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyPollUrl(poll.token)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      {copiedToken === poll.token ? "تم نسخ الرابط" : "نسخ رابط QR"}
                    </button>
                    {poll.status === "open" && (
                      <button
                        type="button"
                        disabled={closingPollId === poll.id}
                        onClick={() => void onClosePoll(poll.id)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                      >
                        {closingPollId === poll.id ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        إغلاق التصويت
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

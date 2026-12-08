import React, { useMemo } from "react";
import { CalendarDays, Clock, Sparkles } from "lucide-react";

export default function AcademicWeekWidget() {
  const info = useMemo(() => {
    const now = new Date();
    // Saudi academic term approximate reference (18-week semester cadence)
    const termStart = new Date(now.getFullYear(), now.getMonth() >= 7 ? 7 : 0, 18);
    const diffDays = Math.max(0, Math.floor((now.getTime() - termStart.getTime()) / (1000 * 60 * 60 * 24)));
    const currentWeek = Math.min(18, Math.max(1, Math.floor(diffDays / 7) + 1));
    const remainingWeeks = Math.max(0, 18 - currentWeek);
    const hijriDate = new Intl.DateTimeFormat("ar-SA-u-ca-islamic", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(now);
    return { currentWeek, remainingWeeks, hijriDate };
  }, []);

  return (
    <div dir="rtl" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200/80 bg-gradient-to-l from-teal-50 via-white to-amber-50/50 px-4 py-3 text-xs shadow-xs">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-700 text-white">
          <CalendarDays className="h-4 w-4" />
        </span>
        <div>
          <div className="font-black text-slate-900">الأسبوع الدراسي {info.currentWeek} من 18</div>
          <div className="text-[11px] text-slate-600">{info.hijriDate}</div>
        </div>
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 font-bold text-teal-800 ring-1 ring-teal-200">
          <Clock className="h-3.5 w-3.5" />
          <span>المتبقي حتى نهاية الفصل: {info.remainingWeeks} أسبوع</span>
        </div>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("sers:open-command-palette"))}
          className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 sm:inline-flex"
        >
          <Sparkles className="h-3.5 w-3.5 text-teal-700" />
          <span>بحث سريع</span>
          <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-600">Ctrl+K</kbd>
        </button>
      </div>
    </div>
  );
}

/**
 * SERS v8.2-S12 (`KS-14`) — Zero-Login Public Student/Parent Exam Seat Lookup View
 *
 * Mobile-first luxury Diriyah Emerald/Gold card rendered on `/p/exam-seat/:token`
 * with ZERO sidebar chrome, ZERO login requirement, `١٢٣ ⇄ 123` toggle, and strict privacy.
 */
import { useState } from "react";
import {
  Building2,
  Compass,
  MapPin,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  formatExamCount,
  formatExamNumber,
  formatExamText,
  formatFloorLabelAr,
} from "./exam-proctor-formatters";
import type {
  PublicExamSeatMatchView,
  PublicExamSeatPortalMetaView,
} from "./exam-proctor-ui-types";

export interface PublicExamSeatLookupViewProps {
  meta: PublicExamSeatPortalMetaView;
  match: PublicExamSeatMatchView | null;
  notFoundMessage: string | null;
  errorMessage: string | null;
  isSearching?: boolean;
  numeralMode: NumeralMode;
  onNumeralModeChange: (mode: NumeralMode) => void;
  onLookup: (query: string) => void;
}

export function PublicExamSeatLookupView({
  meta,
  match,
  notFoundMessage,
  errorMessage,
  isSearching = false,
  numeralMode,
  onNumeralModeChange,
  onLookup,
}: PublicExamSeatLookupViewProps) {
  const [query, setQuery] = useState("");

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="public-exam-seat-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 py-6 sm:px-6 sm:py-10"
    >
      <div className="mx-auto max-w-xl space-y-5">
        {/* Luxury Diriyah Emerald/Gold Mobile-First Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-black text-[#F3DFA2]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                بوابة الاستعلام عن رقم الجلوس (KS-14)
              </span>
              <h1
                className="mt-3 text-xl font-black leading-snug sm:text-2xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                {meta.schoolNameAr}
              </h1>
              <p className="mt-1 text-xs leading-6 text-emerald-50/90">
                {formatExamText(meta.sessionTitleAr, numeralMode)} ·{" "}
                {formatExamText(meta.termLabelAr, numeralMode)} ({formatExamText(meta.academicYear, numeralMode)})
              </p>
            </div>
            <div className="shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={onNumeralModeChange} tone="dark" />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/15 pt-3 text-[11px] font-bold text-emerald-100">
            {meta.committeesCount > 0 && (
              <span className="rounded-lg bg-white/10 px-2.5 py-1">
                {formatExamCount(meta.committeesCount, "committee", numeralMode)}
              </span>
            )}
            {meta.totalSeats > 0 && (
              <span className="rounded-lg bg-white/10 px-2.5 py-1">
                {formatExamCount(meta.totalSeats, "seat", numeralMode)}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-950/50 px-2.5 py-1 text-[#F3DFA2]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              استعلام مباشر بلا تسجيل دخول
            </span>
          </div>
        </header>

        {/* Lookup Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!query.trim()) return;
            onLookup(query.trim());
          }}
          className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <label
            htmlFor="public-exam-seat-query"
            className="block text-sm font-black text-slate-950"
          >
            أدخل رقم الجلوس أو رمز الطالب
          </label>
          <p className="text-xs leading-6 text-slate-600">
            اكتب رقم الجلوس (مثال: ١٠٠١) أو رمز الطالب المدرسي (مثال: STD-101) لعرض بطاقة مقر لجنتك ومقعدك فورًا.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="public-exam-seat-query"
              type="text"
              required
              autoComplete="off"
              data-testid="public-seat-lookup-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="رقم الجلوس أو رمز الطالب..."
              className="min-h-12 flex-1 rounded-xl border border-slate-300 px-3.5 text-sm font-bold text-slate-950 focus:border-[#0D5C46] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isSearching || !query.trim()}
              data-testid="public-seat-lookup-submit"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-sm font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {isSearching ? "جارٍ البحث..." : "استعلام الآن"}
            </button>
          </div>
        </form>

        {/* Error / Not Found States */}
        {errorMessage && (
          <div
            role="alert"
            data-testid="public-seat-lookup-error"
            className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-bold text-rose-900"
          >
            {formatExamText(errorMessage, numeralMode)}
          </div>
        )}

        {notFoundMessage && !match && (
          <div
            role="status"
            data-testid="public-seat-lookup-not-found"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-center text-xs font-bold text-amber-950"
          >
            {formatExamText(notFoundMessage, numeralMode)}
          </div>
        )}

        {/* Seat Match Result Card */}
        {match && (
          <section
            aria-label="بطاقة رقم الجلوس ومقر اللجنة"
            data-testid="public-seat-result-card"
            className="overflow-hidden rounded-3xl border-2 border-[#C8A24B]/60 bg-white shadow-sm"
          >
            <div className="bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] px-5 py-4 text-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold text-[#F3DFA2]">بطاقة دخول قاعة الاختبار</p>
                  <h2 className="mt-0.5 text-lg font-black">{match.studentNameAr}</h2>
                </div>
                <div className="rounded-2xl border border-[#F3DFA2]/50 bg-white/12 px-4 py-2 text-center">
                  <p className="text-[10px] font-bold text-emerald-100">رقم الجلوس</p>
                  <p className="text-2xl font-black text-[#F3DFA2] tabular-nums">
                    {formatExamNumber(match.seatNumber, numeralMode)}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 p-5 text-xs">
              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
                <p className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <Building2 className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                  اللجنة
                </p>
                <p className="mt-1 text-sm font-black text-slate-950">
                  {formatExamText(match.committeeNameAr, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
                <p className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <MapPin className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                  القاعة والدور
                </p>
                <p className="mt-1 text-sm font-black text-slate-950">
                  {match.roomLabelAr ? `${formatExamText(match.roomLabelAr, numeralMode)} · ` : ""}
                  {formatFloorLabelAr(match.floorNumber, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
                <p className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <Compass className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                  موقع المقعد
                </p>
                <p className="mt-1 text-sm font-black text-[#0D5C46] tabular-nums">
                  الصف {formatExamNumber(match.rowIndex, numeralMode)} · العمود{" "}
                  {formatExamNumber(match.columnIndex, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
                <p className="text-[11px] font-bold text-slate-500">الصف والشعبة</p>
                <p className="mt-1 text-sm font-black text-slate-950">
                  {match.gradeLabelAr}
                  {match.sectionLabelAr ? ` — ${match.sectionLabelAr}` : ""}
                </p>
              </div>
            </div>

            <div className="border-t border-slate-100 bg-emerald-50/60 px-5 py-3 text-[11px] font-bold text-emerald-950">
              يُرجى الحضور إلى مقر اللجنة قبل بدء الاختبار بربع ساعة مع إحضار الأدوات المسموح بها.
            </div>
          </section>
        )}

        <footer className="text-center text-[11px] text-slate-500">
          بوابة الاستعلام الآمنة لرقم الجلوس — منصة سيرس SERS
        </footer>
      </div>
    </main>
  );
}

import { useState } from "react";
import { useSearch } from "wouter";
import { BadgeCheck, Clock, Loader2, SearchCheck, XCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";

function initialCode(search: string): string {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("code") ?? "";
}

export default function SchoolQuoteVerifyPage() {
  const search = useSearch();
  const [input, setInput] = useState(() => initialCode(search));
  const [code, setCode] = useState(() => initialCode(search));
  const result = trpc.schoolQuote.verify.useQuery({ code }, { enabled: code.trim().length > 0, retry: false });
  const data = result.data;

  return (
    <main dir="rtl" data-testid="school-quote-verify-page" className="min-h-screen bg-[#F8FAF9] px-4 pt-16 pb-20 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-xl space-y-5">
        <h1 className="flex items-center gap-2 text-2xl font-black text-slate-900">
          <SearchCheck className="h-6 w-6 text-[#0D5C46]" aria-hidden="true" />
          التحقق من عرض سعر SERS
        </h1>
        <form
          className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5 sm:flex-row"
          onSubmit={e => {
            e.preventDefault();
            setCode(input.trim());
          }}
        >
          <label className="flex-1 text-sm font-bold text-slate-800">
            رمز التحقق (12 خانة)
            <input dir="ltr" value={input} onChange={e => setInput(e.target.value)} maxLength={32} data-testid="school-quote-verify-input" className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 font-mono text-sm uppercase" />
          </label>
          <button type="submit" className="min-h-11 self-end rounded-xl bg-[#0D5C46] px-5 text-sm font-extrabold text-white hover:bg-[#0A4A38]">تحقق</button>
        </form>

        {result.isFetching ? (
          <p role="status" className="text-sm text-slate-600"><Loader2 className="ml-1 inline h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />جارٍ التحقق…</p>
        ) : result.error ? (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">{result.error.message}</p>
        ) : data ? (
          <section data-testid="school-quote-verify-result" role="status" className={`rounded-3xl border p-5 text-sm ${data.status === "valid" ? "border-emerald-200 bg-emerald-50 text-emerald-950" : data.status === "expired" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
            <p className="flex items-center gap-2 font-extrabold">
              {data.status === "valid" ? <BadgeCheck className="h-5 w-5" aria-hidden="true" /> : data.status === "expired" ? <Clock className="h-5 w-5" aria-hidden="true" /> : <XCircle className="h-5 w-5" aria-hidden="true" />}
              {data.messageAr}
            </p>
            {data.quote ? (
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt>رقم العرض</dt><dd><bdi dir="ltr">{data.quote.quoteNumber}</bdi></dd>
                <dt>المدرسة</dt><dd>{data.quote.schoolName}</dd>
                <dt>الباقة</dt><dd>{data.quote.planNameAr}</dd>
                <dt>الإجمالي</dt><dd><bdi>{data.quote.totalSar.toFixed(2)} ر.س</bdi> (منها ضريبة <bdi>{data.quote.vatSar.toFixed(2)}</bdi>)</dd>
                <dt>صالح حتى</dt><dd><bdi>{data.quote.validUntil.slice(0, 10)}</bdi></dd>
              </dl>
            ) : null}
          </section>
        ) : null}
      </div>
    </main>
  );
}

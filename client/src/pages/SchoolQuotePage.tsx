import { useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { toast } from "sonner";
import { BadgeCheck, Building2, FileDown, Loader2, Receipt, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { downloadOrShareExportBlob } from "@/lib/pdf-export";
import { base64ToBlob } from "@/pages/account/privacy-utils";

type StageValue = "kindergarten" | "primary" | "intermediate" | "secondary" | "complex";

export function formatSarAmount(value: number): string {
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

/** Reads `?plan=` and keeps it only when it is a known quote-eligible plan id. */
export function resolvePreselectedQuotePlan(search: string, planIds: readonly string[]): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const plan = params.get("plan");
  return plan && planIds.includes(plan) ? plan : null;
}

export default function SchoolQuotePage() {
  const search = useSearch();
  const plansQuery = trpc.schoolQuote.plans.useQuery();
  const [schoolName, setSchoolName] = useState("");
  const [educationDepartment, setEducationDepartment] = useState("");
  const [stage, setStage] = useState<StageValue>("primary");
  const [studentCount, setStudentCount] = useState("300");
  const [teacherCount, setTeacherCount] = useState("25");
  const [planId, setPlanId] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [website, setWebsite] = useState("");

  const plans = plansQuery.data?.plans ?? [];

  useEffect(() => {
    if (!plans.length || planId) return;
    const pre = resolvePreselectedQuotePlan(search, plans.map(p => p.id));
    setPlanId(pre ?? plans.find(p => p.id === "school_full_ops_40")?.id ?? plans[0]!.id);
  }, [plans, planId, search]);

  const selected = useMemo(() => plans.find(p => p.id === planId), [plans, planId]);
  const teachers = Number.parseInt(teacherCount, 10);
  const students = Number.parseInt(studentCount, 10);
  const seatWarning = selected && Number.isFinite(teachers) && teachers > selected.maxSeats;

  const generate = trpc.schoolQuote.generate.useMutation({
    onSuccess: async result => {
      await downloadOrShareExportBlob(base64ToBlob(result.base64, result.mimeType), result.filename, {
        preferShare: false,
      });
      toast.success(`تم إصدار عرض السعر رقم ${result.quoteNumber}.`);
    },
    onError: error => toast.error(error.message),
  });

  const formValid =
    schoolName.trim().length >= 3 &&
    Number.isFinite(teachers) && teachers >= 1 &&
    Number.isFinite(students) && students >= 1 &&
    Boolean(selected);

  return (
    <main dir="rtl" data-testid="school-quote-page" className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pt-16 pb-20 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="rounded-3xl border border-[#C8A24B]/30 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-6 text-white shadow-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
            <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
            عرض سعر رسمي فوري للمدارس
          </span>
          <h1 className="mt-3 text-2xl font-black sm:text-3xl">احصل على عرض سعر PDF خلال ثوانٍ</h1>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-emerald-50/90">
            عرض رسمي باسم مدرستك برقم مرجعي ورمز تحقق، صالح {plansQuery.data?.validityDays ?? 30} يومًا، مع تفصيل ضريبة
            القيمة المضافة 15% — جاهز لتقديمه للجنة المشتريات أو لإصدار أمر شراء.
          </p>
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <form
            data-testid="school-quote-form"
            className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs"
            onSubmit={event => {
              event.preventDefault();
              if (!formValid || !selected) return;
              generate.mutate({
                schoolName: schoolName.trim(),
                educationDepartment: educationDepartment.trim() || undefined,
                stage,
                studentCount: students,
                teacherCount: teachers,
                planId: selected.id,
                contactName: contactName.trim() || undefined,
                contactEmail: contactEmail.trim() || undefined,
                website: website || undefined,
              });
            }}
          >
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              <Building2 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              بيانات المدرسة
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-bold text-slate-800 sm:col-span-2">
                اسم المدرسة *
                <input required minLength={3} maxLength={160} data-testid="school-quote-school-name" value={schoolName} onChange={e => setSchoolName(e.target.value)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
              <label className="block text-sm font-bold text-slate-800">
                إدارة التعليم
                <input maxLength={120} value={educationDepartment} onChange={e => setEducationDepartment(e.target.value)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
              <label className="block text-sm font-bold text-slate-800">
                المرحلة *
                <select value={stage} onChange={e => setStage(e.target.value as StageValue)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm">
                  {(plansQuery.data?.stages ?? []).map(s => (
                    <option key={s.id} value={s.id}>{s.labelAr}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-bold text-slate-800">
                عدد الطلاب *
                <input type="number" inputMode="numeric" min={1} max={20000} required value={studentCount} onChange={e => setStudentCount(e.target.value)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
              <label className="block text-sm font-bold text-slate-800">
                عدد المعلمين والإداريين *
                <input type="number" inputMode="numeric" min={1} max={2000} required data-testid="school-quote-teacher-count" value={teacherCount} onChange={e => setTeacherCount(e.target.value)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
            </div>

            <fieldset>
              <legend className="text-sm font-bold text-slate-800">الباقة *</legend>
              <div className="mt-2 grid gap-3 sm:grid-cols-2" role="radiogroup">
                {plans.map(p => (
                  <label key={p.id} className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-4 text-sm transition ${planId === p.id ? "border-[#0D5C46] bg-[#0D5C46]/5 ring-2 ring-[#0D5C46]/30" : "border-slate-200 hover:border-slate-300"}`}>
                    <span className="flex items-center gap-2 font-extrabold text-slate-900">
                      <input type="radio" name="plan" value={p.id} checked={planId === p.id} onChange={() => setPlanId(p.id)} data-testid={`school-quote-plan-${p.id}`} />
                      {p.nameAr}
                    </span>
                    <span className="text-slate-600">
                      <bdi>{formatSarAmount(p.priceSar)}</bdi> سنويًا شامل الضريبة · حتى <bdi>{p.maxSeats}</bdi> مقعدًا
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-bold text-slate-800">
                اسم مقدم الطلب (اختياري)
                <input maxLength={120} value={contactName} onChange={e => setContactName(e.target.value)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
              <label className="block text-sm font-bold text-slate-800">
                البريد الإلكتروني (اختياري)
                <input type="email" dir="ltr" maxLength={320} value={contactEmail} onChange={e => setContactEmail(e.target.value)} className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
            </div>
            {/* Honeypot — hidden from people and assistive tech */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
              <label>
                الموقع
                <input tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} />
              </label>
            </div>

            {seatWarning ? (
              <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                عدد المعلمين يتجاوز سعة الباقة المختارة ({selected?.maxSeats} مقعدًا)؛ ننصح باختيار باقة أعلى.
              </p>
            ) : null}

            <button type="submit" data-testid="school-quote-submit-btn" disabled={!formValid || generate.isPending} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-sm font-extrabold text-white hover:bg-[#0A4A38] disabled:cursor-not-allowed disabled:opacity-50">
              {generate.isPending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <FileDown className="h-4 w-4" aria-hidden="true" />}
              إصدار عرض السعر PDF
            </button>
          </form>

          <aside className="space-y-4" aria-label="ملخص العرض">
            <div data-testid="school-quote-summary" className="rounded-3xl border border-[#C8A24B]/40 bg-white p-5 shadow-xs">
              <h2 className="text-base font-extrabold text-slate-900">ملخص المبلغ</h2>
              {selected ? (
                <dl className="mt-3 space-y-2 text-sm">
                  <div className="flex justify-between gap-2"><dt className="text-slate-600">الباقة</dt><dd className="font-bold">{selected.nameAr}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-slate-600">قبل الضريبة</dt><dd><bdi>{formatSarAmount(selected.netSar)}</bdi></dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-slate-600">ضريبة القيمة المضافة 15%</dt><dd><bdi>{formatSarAmount(selected.vatSar)}</bdi></dd></div>
                  <div className="flex justify-between gap-2 border-t border-slate-200 pt-2 text-base font-black text-[#0D5C46]"><dt>الإجمالي</dt><dd><bdi>{formatSarAmount(selected.totalSar)}</bdi></dd></div>
                </dl>
              ) : (
                <p role="status" className="mt-3 text-sm text-slate-500">جارٍ تحميل الباقات…</p>
              )}
            </div>
            {generate.data ? (
              <div data-testid="school-quote-result" role="status" className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950">
                <p className="flex items-center gap-2 font-extrabold"><BadgeCheck className="h-4 w-4" aria-hidden="true" />صدر العرض بنجاح</p>
                <p className="mt-2">رقم العرض: <bdi dir="ltr">{generate.data.quoteNumber}</bdi></p>
                <p>رمز التحقق: <bdi dir="ltr" className="font-mono font-bold">{generate.data.verifyCodeDisplay}</bdi></p>
                <Link href={`/school-quote/verify?code=${generate.data.verifyCode12}`} className="mt-2 inline-flex min-h-11 items-center font-bold text-[#0D5C46] underline">
                  التحقق من العرض
                </Link>
              </div>
            ) : null}
            <p className="flex items-start gap-2 text-xs leading-6 text-slate-500">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                نستخدم بيانات النموذج لإصدار العرض فقط. راجع{" "}
                <Link href="/legal/privacy" className="underline underline-offset-2 hover:text-[#0D5C46]">
                  سياسة الخصوصية
                </Link>
                .
              </span>
            </p>
          </aside>
        </div>
      </div>
    </main>
  );
}

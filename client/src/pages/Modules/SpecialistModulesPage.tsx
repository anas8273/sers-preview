import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Baby,
  CheckCircle2,
  HeartPulse,
  Lock,
  Printer,
  Search,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";
import {
  isEarlyInterventionTrack,
  type ObsChildInputState,
  type SpedTrack,
} from "@shared/m7b-specialist-contracts";

type TabId = "beh-case" | "obs-child" | "sped-iep" | "gift-nom" | "health" | "activity";

function readInitialTab(): TabId {
  if (typeof window === "undefined") return "beh-case";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "beh-case" || tab === "behavior") return "beh-case";
  if (tab === "obs-child" || tab === "kg") return "obs-child";
  if (tab === "sped-iep" || tab === "sped") return "sped-iep";
  if (tab === "gift-nom" || tab === "gifted") return "gift-nom";
  if (tab === "health" || tab === "health-counselor") return "health";
  if (tab === "activity" || tab === "student-activity") return "activity";
  return "beh-case";
}

function parseCodeList(raw: string): string[] {
  return raw
    .split(/[،,\n]/)
    .map(item => item.trim())
    .filter(Boolean);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type StatusTone = "teal" | "emerald" | "amber" | "rose" | "slate" | "purple";

const STATUS_TONE_CLASS: Record<StatusTone, string> = {
  teal: "bg-teal-50 text-teal-800 border-teal-200",
  emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
  amber: "bg-amber-50 text-amber-900 border-amber-200",
  rose: "bg-rose-50 text-rose-800 border-rose-200",
  slate: "bg-slate-100 text-slate-700 border-slate-200",
  purple: "bg-purple-50 text-purple-800 border-purple-200",
};

interface PrintableField {
  label: string;
  value: string;
}

function openSpecialistA4PrintCard(opts: {
  moduleCode: string;
  title: string;
  schoolName: string;
  statusLabel: string;
  fields: PrintableField[];
}) {
  if (typeof window === "undefined") return;
  const printWin = window.open("", "_blank");
  if (!printWin) return;
  printWin.opener = null;
  const nowStr = new Date().toLocaleString("ar-SA");
  const rowsHtml = opts.fields
    .map(
      f => `<tr><th>${escapeHtml(f.label)}</th><td>${escapeHtml(f.value || "—")}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(opts.title)} — ${escapeHtml(opts.moduleCode)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 18px; background: #fff; direction: rtl; }
    .no-print { display: flex; gap: 8px; justify-content: flex-end; margin-bottom: 14px; }
    .no-print button { padding: 8px 14px; border-radius: 8px; border: 1px solid #0f766e; background: #0f766e; color: #fff; font-weight: 700; cursor: pointer; font-family: inherit; }
    .no-print button.secondary { background: #fff; color: #0f172a; border-color: #cbd5e1; }
    .sheet { border: 1.5px solid #0f766e; border-radius: 12px; padding: 20px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 14px; }
    .header h1 { margin: 0; font-size: 18px; color: #0f172a; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #475569; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #f0fdfa; color: #115e59; border: 1px solid #99f6e4; }
    .pdpl { background: #fffbeb; border: 1px solid #fcd34d; color: #78350f; border-radius: 8px; padding: 8px 12px; font-size: 11px; margin-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 9px 10px; text-align: right; vertical-align: top; }
    th { width: 32%; background: #f8fafc; font-weight: 700; color: #334155; }
    .footer { margin-top: 22px; display: flex; justify-content: space-between; font-size: 11px; color: #475569; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
    @media print { .no-print { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="no-print">
    <button type="button" onclick="window.print()">طباعة / حفظ كـ PDF (A4)</button>
    <button type="button" class="secondary" onclick="window.close()">إغلاق</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <h1>${escapeHtml(opts.title)}</h1>
        <p>المدرسة: ${escapeHtml(opts.schoolName)} · الوحدة: ${escapeHtml(opts.moduleCode)}</p>
      </div>
      <span class="badge">${escapeHtml(opts.statusLabel)}</span>
    </div>
    <div class="pdpl">
      <strong>تنبيه حماية بيانات القاصرين (PDPL):</strong> هذه البطاقة للاستخدام الداخلي المصرح به فقط داخل متصفح المختص، ويُحظر نشرها كرابط عام أو تداولها خارج نطاق الاختصاص.
    </div>
    <table><tbody>${rowsHtml}</tbody></table>
    <div class="footer">
      <span>تاريخ الطباعة: ${escapeHtml(nowStr)}</span>
      <span>توقيع المختص / الاعتماد: ____________________</span>
    </div>
  </div>
  <script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 180); });</script>
</body>
</html>`;
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
}

interface RecordColumn<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
}

function SpecialistRecordTable<T extends { id?: number | string }>({
  title,
  moduleCode,
  rows,
  isLoading,
  emptyText,
  columns,
  getSearchText,
  getStatus,
  onPrintRow,
}: {
  title: string;
  moduleCode: string;
  rows: T[];
  isLoading?: boolean;
  emptyText: string;
  columns: Array<RecordColumn<T>>;
  getSearchText: (row: T) => string;
  getStatus: (row: T) => { label: string; tone: StatusTone };
  onPrintRow: (row: T) => void;
}) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const statusOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const row of rows) {
      labels.add(getStatus(row).label);
    }
    return Array.from(labels);
  }, [rows, getStatus]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(row => {
      const status = getStatus(row).label;
      if (statusFilter !== "all" && status !== statusFilter) return false;
      if (!q) return true;
      return `${getSearchText(row)} ${status}`.toLowerCase().includes(q);
    });
  }, [rows, query, statusFilter, getSearchText, getStatus]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs sm:text-sm font-black text-slate-900">{title}</h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
            {filteredRows.length} / {rows.length}
          </span>
        </div>
        <span className="text-[11px] font-bold text-slate-500">{moduleCode}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="بحث فوري في السجلات..."
            aria-label={`بحث في ${title}`}
            className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-8 pl-3 text-xs focus:border-teal-600 focus:outline-none"
          />
        </div>
        {statusOptions.length > 1 && (
          <select
            aria-label={`تصفية الحالة في ${title}`}
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
          >
            <option value="all">جميع الحالات</option>
            {statusOptions.map(label => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>

      {isLoading ? (
        <p className="py-4 text-center text-xs text-slate-500">جاري تحميل السجلات...</p>
      ) : filteredRows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-xs text-slate-500">
          {rows.length === 0 ? emptyText : "لا توجد سجلات مطابقة لمعايير البحث الحالية."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[600px] border-collapse text-right text-xs">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                {columns.map(col => (
                  <th key={col.key} className="border-b border-slate-200 px-3 py-2 font-bold">
                    {col.header}
                  </th>
                ))}
                <th className="border-b border-slate-200 px-3 py-2 font-bold">الحالة</th>
                <th className="border-b border-slate-200 px-3 py-2 font-bold">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.map((row, idx) => {
                const status = getStatus(row);
                return (
                  <tr key={String(row.id ?? idx)} className="hover:bg-slate-50/70">
                    {columns.map(col => (
                      <td key={col.key} className="px-3 py-2 text-slate-800">
                        {col.render(row)}
                      </td>
                    ))}
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE_CLASS[status.tone]}`}
                      >
                        {status.label}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onPrintRow(row)}
                        className="inline-flex items-center gap-1 rounded-lg border border-teal-700 bg-white px-2.5 py-1 text-[11px] font-bold text-teal-800 hover:bg-teal-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        طباعة بطاقة رسمية A4
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function SpecialistModulesPage() {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<TabId>(readInitialTab);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  // BEH-CASE & HEALTH-NOTICE state
  const [behStudentCode, setBehStudentCode] = useState("STU-01");
  const [behIncidentType, setBehIncidentType] = useState("absence_unclassified");
  const [behReferralTo, setBehReferralTo] = useState("U-CSL");
  const [behSummary, setBehSummary] = useState("");
  const [behResult, setBehResult] = useState<any>(null);
  const [behMessage, setBehMessage] = useState<string | null>(null);

  const [healthStudentCode, setHealthStudentCode] = useState("STU-01");
  const [healthNote, setHealthNote] = useState("متابعة صحية سرية");
  const [healthMessage, setHealthMessage] = useState<string | null>(null);

  // OBS-CHILD state (3 states)
  const [kgChildCode, setKgChildCode] = useState("KG-01");
  const [kgIndicators, setKgIndicators] = useState<
    Array<{ code: string; title: string; state: ObsChildInputState }>
  >([
    { code: "KG-IND-1", title: "التعبير اللغوي التلقائي", state: "achieved" },
    { code: "KG-IND-2", title: "التآزر الحركي الدقيق", state: "not_shown" },
    { code: "KG-IND-3", title: "العمل التعاوني بالمجموعات", state: "no_opportunity" },
  ]);
  const [kgResult, setKgResult] = useState<any>(null);
  const [kgFamilySummary, setKgFamilySummary] = useState<any>(null);
  const [kgMessage, setKgMessage] = useState<string | null>(null);

  // SPED-IEP state
  const [spedStudentCode, setSpedStudentCode] = useState("SP-01");
  const [spedTrack, setSpedTrack] = useState<SpedTrack>("learning_disabilities");
  const [spedFamilySummary, setSpedFamilySummary] = useState("ملخص خطة الطالب الفردية");
  const [spedModel18Goals, setSpedModel18Goals] = useState("تطوير المهارات النمائية المبكرة");
  const [spedCreated, setSpedCreated] = useState<any>(null);
  const [spedAiDraft, setSpedAiDraft] = useState<any>(null);
  const [spedMessage, setSpedMessage] = useState<string | null>(null);

  // GIFT-NOM state
  const [giftTitle, setGiftTitle] = useState("أولمبياد الإبداع والعلوم");
  const [giftWorkItemId, setGiftWorkItemId] = useState<string>("");
  const [giftNomineesRaw, setGiftNomineesRaw] = useState("STU-01, STU-02, STU-03, STU-04");
  const [giftParticipantsRaw, setGiftParticipantsRaw] = useState("STU-01, STU-02, STU-03");
  const [giftWinnersRaw, setGiftWinnersRaw] = useState("STU-01");
  const [giftResult, setGiftResult] = useState<any>(null);
  const [giftMessage, setGiftMessage] = useState<string | null>(null);

  // P1-4: رائد النشاط
  const [actTitle, setActTitle] = useState("");
  const [actType, setActType] = useState<"نادي / جماعة طلابية" | "خطة النشاط الفصلية" | "مسابقة / مناسبة وطنية">("نادي / جماعة طلابية");
  const [actSupervisor, setActSupervisor] = useState("رائد النشاط");
  const [actMembersCount, setActMembersCount] = useState("25");
  const [actDate, setActDate] = useState("2026-10-20");
  const [actRecords, setActRecords] = useState<
    Array<{ id: string; title: string; type: string; supervisor: string; membersCount: number; date: string; status: "منفذ" | "قيد التنفيذ" }>
  >([
    { id: "ACT-1", title: "النادي العلمي والروبوت", type: "نادي / جماعة طلابية", supervisor: "أ. ماجد القحطاني", membersCount: 28, date: "2026-10-05", status: "قيد التنفيذ" },
    { id: "ACT-2", title: "فعاليات اليوم الوطني السعودي والاحتفاء بالهوية", type: "مسابقة / مناسبة وطنية", supervisor: "رائد النشاط", membersCount: 410, date: "2026-09-23", status: "منفذ" },
  ]);
  const [conflictState, setConflictState] = useState<{
    message: string;
    reload: () => Promise<void>;
  } | null>(null);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const orgs = orgsQuery.data ?? [];
  // X005 / A14: Require explicit school selection when user belongs to multiple schools (never blindly auto-select orgs[0])
  const needsSchoolSelection = orgs.length > 1 && selectedOrgId === undefined;
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);
  const activeOrgName = orgs.find(o => o.id === activeOrgId)?.name ?? "المدرسة";

  const principalAggQuery = trpc.domain.schoolModules.pdpl.principalAggregate.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );

  const schoolHealthOverviewQuery = trpc.schoolHealth.overview.useQuery(
    { organizationId: activeOrgId ?? 0, academicYearLabel: "1448هـ" },
    { enabled: Boolean(activeOrgId) && activeTab === "health", retry: false },
  );

  const behListQuery = trpc.domain.schoolModules.behaviorCase.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "beh-case", retry: false },
  );

  const kgListQuery = trpc.domain.schoolModules.kgObservation.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "obs-child", retry: false },
  );

  const spedListQuery = trpc.domain.schoolModules.spedIep.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "sped-iep", retry: false },
  );

  const giftSummaryQuery = trpc.domain.schoolModules.gifted.getSummary.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "gift-nom", retry: false },
  );

  const createBehMutation = trpc.domain.schoolModules.behaviorCase.create.useMutation();
  const logBehEventMutation = trpc.domain.schoolModules.behaviorCase.logEvent.useMutation();
  const createHealthMutation = trpc.domain.schoolModules.healthNotice.create.useMutation();
  const createKgMutation = trpc.domain.schoolModules.kgObservation.create.useMutation();
  const exportKgFamilyMutation =
    trpc.domain.schoolModules.kgObservation.exportFamilySummary.useMutation();
  const createSpedMutation = trpc.domain.schoolModules.spedIep.create.useMutation();
  const suggestAiMutation = trpc.domain.schoolModules.spedIep.suggestAiDraft.useMutation();
  const approveAiMutation = trpc.domain.schoolModules.spedIep.approveAiDraft.useMutation();
  const createGiftedMutation = trpc.domain.schoolModules.gifted.createNomination.useMutation();

  const handleModuleMutationError = (
    err: unknown,
    setMsg: (m: string) => void,
    fallback: string,
    reload: () => Promise<void>,
  ) => {
    if (isTrpcConflictError(err)) {
      const msg = extractConflictMessage(err);
      setConflictState({ message: msg, reload });
      setMsg(msg);
      return;
    }
    setMsg((err as { message?: string } | null)?.message || fallback);
  };

  const handleCreateBehaviorCase = async () => {
    if (!activeOrgId) return;
    setBehMessage(null);
    setConflictState(null);
    try {
      const res = await createBehMutation.mutateAsync({
        organizationId: activeOrgId,
        studentCode: behStudentCode,
        ruleBook: "1447",
        incidentType: behIncidentType,
        referralTo: behReferralTo || undefined,
        summary: behSummary || undefined,
      });
      setBehResult(res);
      setBehMessage(
        res.disciplineActionBlocked
          ? "تم توثيق الحالة مع حظر الإجراء التأديبي (قواعد 1447هـ) لحين تصنيف الغياب."
          : `تم تسجيل الحالة السلوكية (#${res.id}) بنجاح.`,
      );
      await Promise.all([principalAggQuery.refetch(), behListQuery.refetch()]);
    } catch (err: any) {
      handleModuleMutationError(err, setBehMessage, "تعذر تسجيل الحالة السلوكية.", async () => {
        await Promise.all([principalAggQuery.refetch(), behListQuery.refetch()]);
      });
    }
  };

  const handleClassifyAbsence = async (classification: "excused" | "unexcused") => {
    if (!behResult?.id) return;
    setBehMessage(null);
    setConflictState(null);
    try {
      const res = await logBehEventMutation.mutateAsync({
        recordId: behResult.id,
        eventType: "classify_absence",
        idempotencyKey: `ui-classify-${behResult.id}-${classification}`,
        classification,
      });
      setBehResult((prev: any) => ({
        ...prev,
        status: res.status,
        disciplineActionBlocked: res.disciplineActionBlocked,
      }));
      setBehMessage("تم تصنيف الغياب ورفع قيد الإجراء التأديبي.");
      await behListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setBehMessage, "تعذر تصنيف الغياب.", async () => {
        await Promise.all([principalAggQuery.refetch(), behListQuery.refetch()]);
      });
    }
  };

  const handleCreateHealthNotice = async () => {
    if (!activeOrgId) return;
    setHealthMessage(null);
    setConflictState(null);
    try {
      const res = await createHealthMutation.mutateAsync({
        organizationId: activeOrgId,
        studentCode: healthStudentCode,
        note: healthNote,
      });
      setHealthMessage(`تم حفظ الإشعار الصحي السري (#${res.id}) في نطاق الاختصاص.`);
      await principalAggQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setHealthMessage, "تعذر حفظ الإشعار الصحي.", async () => {
        await principalAggQuery.refetch();
      });
    }
  };

  const handleCreateKgObservation = async () => {
    if (!activeOrgId) return;
    setKgMessage(null);
    setConflictState(null);
    try {
      const res = await createKgMutation.mutateAsync({
        organizationId: activeOrgId,
        childCode: kgChildCode,
        indicators: kgIndicators,
      });
      setKgResult(res);
      setKgMessage(`تم تسجيل بطاقة ملاحظة الطفل (${res.statusLabel}).`);
      await kgListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setKgMessage, "تعذر حفظ بطاقة الملاحظة.", async () => {
        await Promise.all([orgsQuery.refetch(), kgListQuery.refetch()]);
      });
    }
  };

  const handleExportKgFamilySummary = async () => {
    if (!activeOrgId) return;
    setKgMessage(null);
    setConflictState(null);
    try {
      const res = await exportKgFamilyMutation.mutateAsync({
        organizationId: activeOrgId,
        childCode: kgChildCode,
      });
      setKgFamilySummary(res);
      setKgMessage(`تم إعداد ملخص الأسرة المنفرد للطفل (${res.childCode}) دون كشف أي أطفال آخرين.`);
    } catch (err: any) {
      handleModuleMutationError(err, setKgMessage, "تعذر إعداد ملخص الأسرة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const showModel18 = isEarlyInterventionTrack(spedTrack);

  const handleCreateSpedIep = async () => {
    if (!activeOrgId) return;
    setSpedMessage(null);
    setConflictState(null);
    try {
      const res = await createSpedMutation.mutateAsync({
        organizationId: activeOrgId,
        studentCode: spedStudentCode,
        track: spedTrack,
        familySummary: spedFamilySummary,
        model18Fields: showModel18
          ? { pathway: "model_18", familyGoals: spedModel18Goals }
          : null,
      });
      setSpedCreated(res);
      setSpedAiDraft(null);
      setSpedMessage(`تم إنشاء البرنامج التربوي الفردي (#${res.id}) معزولاً عن DEV-IND.`);
      await spedListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setSpedMessage, "تعذر إنشاء البرنامج التربوي الفردي.", async () => {
        await spedListQuery.refetch();
      });
    }
  };

  const handleSuggestSpedAi = async () => {
    if (!spedCreated?.id) return;
    setSpedMessage(null);
    setConflictState(null);
    try {
      const draft = await suggestAiMutation.mutateAsync({
        recordId: spedCreated.id,
        focusArea: spedFamilySummary,
        goalsCount: 3,
      });
      setSpedAiDraft(draft);
      setSpedMessage("تم توليد مسودة مقترحة بالذكاء الاصطناعي — بانتظار اعتماد المختص.");
    } catch (err: any) {
      handleModuleMutationError(err, setSpedMessage, "تعذر اقتراح مسودة الذكاء الاصطناعي.", async () => {
        await spedListQuery.refetch();
      });
    }
  };

  const handleApproveSpedAi = async () => {
    if (!spedCreated?.id || !spedAiDraft?.eventId) return;
    setSpedMessage(null);
    setConflictState(null);
    try {
      const res = await approveAiMutation.mutateAsync({
        recordId: spedCreated.id,
        eventId: spedAiDraft.eventId,
      });
      setSpedAiDraft((prev: any) => ({
        ...prev,
        approvedBySpecialistUserId: res.approvedBySpecialistUserId,
      }));
      setSpedMessage("تم اعتماد المسودة من المختص وتطبيق الأهداف على الملف.");
      await spedListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setSpedMessage, "تعذر اعتماد المسودة.", async () => {
        await spedListQuery.refetch();
      });
    }
  };

  const handleCreateGiftedNomination = async () => {
    if (!activeOrgId) return;
    setGiftMessage(null);
    setConflictState(null);
    try {
      const parsedWorkId = Number(giftWorkItemId);
      const res = await createGiftedMutation.mutateAsync({
        organizationId: activeOrgId,
        opportunityTitle: giftTitle || undefined,
        workItemId:
          Number.isInteger(parsedWorkId) && parsedWorkId > 0
            ? parsedWorkId
            : undefined,
        nominees: parseCodeList(giftNomineesRaw),
        participants: parseCodeList(giftParticipantsRaw),
        winners: parseCodeList(giftWinnersRaw),
      });
      setGiftResult(res);
      setGiftMessage(
        `تم حفظ الترشيح — نسبة المشاركة ${res.participationPercent}% ونسبة الفوز ${res.winPercent}%.`,
      );
      await giftSummaryQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setGiftMessage, "تعذر تسجيل ترشيح الموهوبين.", async () => {
        await Promise.all([orgsQuery.refetch(), giftSummaryQuery.refetch()]);
      });
    }
  };

  const tabs: Array<{ id: TabId; label: string; icon: any }> = [
    { id: "beh-case", label: "التوجيه السلوكي", icon: ShieldAlert },
    { id: "obs-child", label: "ملاحظة رياض الأطفال", icon: Baby },
    { id: "sped-iep", label: "التربية الخاصة (SPED-IEP)", icon: UserCheck },
    { id: "gift-nom", label: "رعاية الموهوبين (GIFT-NOM)", icon: Award },
    { id: "health", label: "الموجه الصحي (PDPL)", icon: HeartPulse },
    { id: "activity", label: "رائد النشاط", icon: Sparkles },
  ];

  return (
    <div dir="rtl" className="min-h-screen bg-[#F8FAFC] text-slate-900">
      <AppSidebar />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="mr-12 min-w-0 lg:mr-0">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-900"
              >
                <ArrowRight className="h-4 w-4" />
                العودة إلى لوحة العمل
              </button>
              <h1
                className="text-xl sm:text-2xl font-black text-slate-900"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                وحدات المختصين ورعاية القاصرين والموهوبين
              </h1>
              <p className="text-xs sm:text-sm text-slate-600">
                BEH-CASE (1447هـ) · OBS-CHILD (3 حالات) · SPED-IEP ونموذج 18 · GIFT-NOM
              </p>
            </div>

            {orgs.length > 0 && (
              <label className="text-xs font-bold text-slate-700">
                المدرسة
                <select
                  value={activeOrgId ?? ""}
                  onChange={e => setSelectedOrgId(Number(e.target.value) || undefined)}
                  className="mt-1 block w-full sm:w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                >
                  {orgs.length > 1 && <option value="">اختر المدرسة أولًا...</option>}
                  {orgs.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {needsSchoolSelection && (
            <section
              role="status"
              aria-label="يلزم اختيار المدرسة"
              className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
            >
              <p className="font-bold">لديك عضوية نشطة في أكثر من مدرسة — يرجى اختيار المدرسة صراحةً أولًا</p>
              <p className="mt-1">لا يتم اختيار أول مدرسة تلقائيًا لحماية خصوصية سجلات القاصرين وعزل بيانات المدارس.</p>
            </section>
          )}

          {/* S13 Deepening CTA Banner -> /support/specialists-v2 & /support/activity-culture */}
          <section
            aria-label="الترقية إلى منظومة التخصصات المتقدمة والنشاط وسفير الثقافة"
            data-testid="specialist-modules-s13-cta-banner"
            className="rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-4 text-white shadow-xs"
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0 space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  منظومة التخصصات المتقدمة والوثائق الذكية الـ 136 (100%)
                </span>
                <h2 className="text-sm font-black sm:text-base" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                  انتقل إلى الواجهات التخصصية المتعمّقة للإنذار المبكر وبنك أهداف SPED-IEP والنشاط وسفير الثقافة
                </h2>
                <p className="text-xs leading-6 text-emerald-50/90">
                  تشمل حراسة 100+100 للتعويض والغياب، خريطة الظواهر السلوكية المجهولة، نقل ملف IEP بين المعلمين، سقف 10% للنشاط، 40 ساعة تطوع، الإذاعة PDF، ونماذج الشراكة الـ 13 «حيّاك / نهتم بك».
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                <Link
                  href="/support/specialists-v2"
                  data-testid="cta-link-specialists-v2"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#F3DFA2] px-4 py-2 text-xs font-black text-[#0A4A38] shadow-xs transition hover:bg-[#f7e8b9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  التخصصات المتقدمة (136/136)
                </Link>
                <Link
                  href="/support/activity-culture"
                  data-testid="cta-link-activity-culture"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2 text-xs font-black text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3DFA2]"
                >
                  <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  النشاط والتطوع وسفير الثقافة
                </Link>
              </div>
            </div>
          </section>

          {/* PDPL Confidentiality Banner */}
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
          >
            <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <span className="font-black">حماية بيانات القاصرين (PDPL): </span>
              تُحفظ سجلات الطلاب الفردية في نطاق الاختصاص فقط، ويُحظر نشرها كرابط عام أو نسخها كملف شخصي أو كشف هويات الطلاب في تقارير القيادة الإجمالية.
            </div>
          </div>

          {/* Responsive Tab Navigation */}
          <nav
            role="tablist"
            aria-label="أقسام وحدات المختصين"
            className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
          >
            {tabs.map(t => {
              const Icon = t.icon;
              const isActive = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setConflictState(null);
                    setActiveTab(t.id);
                  }}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                    isActive
                      ? "bg-teal-700 text-white shadow-sm"
                      : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {t.label}
                </button>
              );
            })}
          </nav>

          {orgsQuery.error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
              <span>تعذر تحميل بيانات المدارس.</span>
              <button
                type="button"
                onClick={() => void orgsQuery.refetch()}
                className="min-h-10 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-bold text-red-800 hover:bg-red-100"
              >
                إعادة المحاولة
              </button>
            </div>
          )}

          {!orgsQuery.isLoading && !orgsQuery.error && orgs.length === 0 && (
            <section
              role="status"
              aria-label="لا توجد مدرسة مرتبطة"
              className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
            >
              <p className="font-bold">لا توجد مدرسة مرتبطة بحسابك حاليًا</p>
              <p className="mt-1">
                تتطلب هذه الوحدات مساحة عمل مدرسية نشطة. أنشئ مدرسة أو انضم إلى مدرسة لتفعيل الحفظ والمزامنة المدرسية.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href="/account"
                  className="inline-flex min-h-10 items-center rounded-xl bg-teal-700 px-3.5 py-2 font-bold text-white hover:bg-teal-800"
                >
                  إنشاء أو الانضمام إلى مدرسة من الحساب
                </Link>
                <Link
                  href="/work"
                  className="inline-flex min-h-10 items-center rounded-xl border border-amber-300 bg-white px-3.5 py-2 font-bold text-amber-950 hover:bg-amber-100"
                >
                  الانتقال إلى أعمالي الشخصية
                </Link>
              </div>
            </section>
          )}

          {conflictState && (
            <ConflictRecoveryAlert
              message={conflictState.message}
              reloadLabel="تحديث من الخادم"
              isReloading={isReloadingConflict}
              onReload={async () => {
                setIsReloadingConflict(true);
                try {
                  await conflictState.reload();
                  setConflictState(null);
                } finally {
                  setIsReloadingConflict(false);
                }
              }}
              onDismiss={() => setConflictState(null)}
            />
          )}

          {/* TAB 1: BEH-CASE & HEALTH-NOTICE + PDPL Aggregate */}
          {activeTab === "beh-case" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-black text-slate-900">
                      سجل السلوك والحالات الفردية (قواعد 1447هـ)
                    </h2>
                    <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                      BEH-CASE
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="text-xs font-bold text-slate-700">
                      رمز الطالب المشفر
                      <input
                        value={behStudentCode}
                        onChange={e => setBehStudentCode(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      نوع الواقعة
                      <select
                        value={behIncidentType}
                        onChange={e => setBehIncidentType(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      >
                        <option value="absence_unclassified">غياب غير مصنف (1447هـ)</option>
                        <option value="absence_unexcused">غياب بدون عذر</option>
                        <option value="behavior_note">ملاحظة سلوكية</option>
                      </select>
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      التحويل إلى مختص
                      <input
                        value={behReferralTo}
                        onChange={e => setBehReferralTo(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      موجز الحالة (داخلي سري)
                      <input
                        value={behSummary}
                        onChange={e => setBehSummary(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCreateBehaviorCase()}
                      disabled={createBehMutation.isPending || !activeOrgId}
                      className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      تسجيل الحالة السلوكية
                    </button>
                    {behResult?.disciplineActionBlocked && (
                      <button
                        type="button"
                        onClick={() => void handleClassifyAbsence("unexcused")}
                        disabled={logBehEventMutation.isPending}
                        className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
                      >
                        تصنيف الغياب (بدون عذر)
                      </button>
                    )}
                  </div>
                  {behResult?.disciplineActionBlocked && (
                    <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-900">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      قواعد 1447هـ: الإجراء التأديبي محظور حتى يُصنَّف الغياب (بعذر/بدون عذر).
                    </div>
                  )}
                  {behMessage && (
                    <p role="status" className="text-xs font-bold text-teal-800">
                      {behMessage}
                    </p>
                  )}
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-black text-slate-900">
                      المتابعة الصحية السرية
                    </h2>
                    <HeartPulse className="h-4 w-4 text-rose-600" />
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="text-xs font-bold text-slate-700">
                      رمز الطالب
                      <input
                        value={healthStudentCode}
                        onChange={e => setHealthStudentCode(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      ملاحظة صحية سرية
                      <textarea
                        rows={2}
                        value={healthNote}
                        onChange={e => setHealthNote(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCreateHealthNotice()}
                    disabled={createHealthMutation.isPending || !activeOrgId}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-900 disabled:opacity-50"
                  >
                    حفظ الإشعار الصحي السري
                  </button>
                  {healthMessage && (
                    <p role="status" className="text-xs font-bold text-slate-800">
                      {healthMessage}
                    </p>
                  )}
                </section>
              </div>

              {/* Principal Anonymized PDPL Aggregate */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-black text-slate-900">
                    ملخص القيادة المجمع (PDPL منزوع الهوية)
                  </h2>
                  <span className="text-[11px] font-bold text-slate-500">
                    لا يحتوي على رموز طلاب أو تفاصيل صحية
                  </span>
                </div>
                {principalAggQuery.data ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">إجمالي طلاب المدرسة</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.totalSchoolStudents}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">الحالات السلوكية</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.incidentsCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">الطلاب المتفردون</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.uniqueStudentsCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">ملاحظات الطفولة</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.kgObservationsCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">حالات التربية الخاصة</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.spedCasesCount}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    الإحصاء الإجمالي متاح للقيادة والمختصين المصرح لهم في المدرسة.
                  </p>
                )}
              </section>

              <SpecialistRecordTable
                title="سجل الحالات السلوكية الفردية"
                moduleCode="BEH-CASE"
                rows={behListQuery.data?.items ?? []}
                isLoading={behListQuery.isLoading}
                emptyText="لا توجد حالات سلوكية مسجلة في هذه المدرسة حاليًا."
                columns={[
                  { key: "id", header: "#", render: row => <span className="font-mono font-bold">#{row.id}</span> },
                  { key: "studentCode", header: "رمز الطالب", render: row => <span className="font-bold">{row.studentCode}</span> },
                  {
                    key: "incidentType",
                    header: "نوع الواقعة",
                    render: row =>
                      row.incidentType === "absence_unclassified"
                        ? "غياب غير مصنف"
                        : row.incidentType === "absence_unexcused"
                          ? "غياب بدون عذر"
                          : row.incidentType === "behavior_note"
                            ? "ملاحظة سلوكية"
                            : row.incidentType,
                  },
                  { key: "ruleBook", header: "اللائحة", render: row => `${row.ruleBook}هـ` },
                  {
                    key: "blocked",
                    header: "قيد التأديب",
                    render: row => (row.disciplineActionBlocked ? "محظور حتى التصنيف" : "مسموح"),
                  },
                ]}
                getSearchText={row =>
                  `${row.id} ${row.studentCode} ${row.incidentType} ${row.ruleBook} ${row.status}`
                }
                getStatus={row =>
                  row.disciplineActionBlocked
                    ? { label: "بانتظار تصنيف الغياب", tone: "rose" }
                    : row.status === "closed"
                      ? { label: "مغلقة", tone: "emerald" }
                      : { label: row.status === "open" ? "مفتوحة" : row.status, tone: "teal" }
                }
                onPrintRow={row =>
                  openSpecialistA4PrintCard({
                    moduleCode: "BEH-CASE",
                    title: `بطاقة حالة سلوكية رقم #${row.id}`,
                    schoolName: activeOrgName,
                    statusLabel: row.disciplineActionBlocked ? "بانتظار تصنيف الغياب" : row.status,
                    fields: [
                      { label: "رقم السجل", value: `#${row.id}` },
                      { label: "رمز الطالب المشفر", value: row.studentCode },
                      { label: "نوع الواقعة", value: row.incidentType },
                      { label: "اللائحة المطبقة", value: `قواعد السلوك والمواظبة ${row.ruleBook}هـ` },
                      {
                        label: "حالة قيد الإجراء التأديبي",
                        value: row.disciplineActionBlocked
                          ? "محظور حتى تصنيف الغياب (بعذر / بدون عذر)"
                          : "غير محظور",
                      },
                      { label: "حالة السجل", value: row.status },
                    ],
                  })
                }
              />
            </div>
          )}

          {/* TAB 2: OBS-CHILD (3-state Kindergarten Observation) */}
          {activeTab === "obs-child" && (
            <div className="space-y-5">
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    بطاقة ملاحظة الطفل النمائية (3 حالات)
                  </h2>
                  <p className="text-xs text-slate-600">
                    تُستبعد حالة «لم تتح فرصة الملاحظة» من البسط والمقام تلقائياً.
                  </p>
                </div>
                <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                  OBS-CHILD
                </span>
              </div>

              <label className="block max-w-xs text-xs font-bold text-slate-700">
                رمز الطفل
                <input
                  value={kgChildCode}
                  onChange={e => setKgChildCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </label>

              <div className="space-y-2">
                {kgIndicators.map((ind, idx) => (
                  <div
                    key={ind.code}
                    className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="text-xs font-bold text-slate-800">{ind.title}</span>
                    <select
                      aria-label={ind.title}
                      value={ind.state}
                      onChange={e => {
                        const nextState = e.target.value as ObsChildInputState;
                        setKgIndicators(prev =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, state: nextState } : item,
                          ),
                        );
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                    >
                      <option value="achieved">متحققة (ضمن المقام والبسط)</option>
                      <option value="not_shown">لم يظهر بعد (ضمن المقام)</option>
                      <option value="no_opportunity">لم تتح فرصة الملاحظة (مستبعدة)</option>
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCreateKgObservation()}
                  disabled={createKgMutation.isPending || !activeOrgId}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  حفظ الملاحظة النمائية
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportKgFamilySummary()}
                  disabled={exportKgFamilyMutation.isPending || !activeOrgId}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  تصدير ملخص الأسرة (طفل واحد فقط)
                </button>
              </div>

              {kgResult && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-black text-slate-900">
                    النتيجة: {kgResult.statusLabel} (المتحقق: {kgResult.achievedCount} / المقام الفعلي: {kgResult.denominator})
                  </p>
                </div>
              )}

              {kgFamilySummary && (
                <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-950">
                  <p className="font-bold">{kgFamilySummary.summaryText}</p>
                </div>
              )}

              {kgMessage && (
                <p role="status" className="text-xs font-bold text-teal-800">
                  {kgMessage}
                </p>
              )}
            </section>

            <SpecialistRecordTable
              title="سجل بطاقات ملاحظة أطفال الروضة"
              moduleCode="OBS-CHILD"
              rows={kgListQuery.data?.items ?? []}
              isLoading={kgListQuery.isLoading}
              emptyText="لا توجد بطاقات ملاحظة نمائية مسجلة حاليًا."
              columns={[
                { key: "id", header: "#", render: row => <span className="font-mono font-bold">#{row.id}</span> },
                { key: "childCode", header: "رمز الطفل", render: row => <span className="font-bold">{row.childCode}</span> },
                {
                  key: "counts",
                  header: "المتحقق / المقام الفعلي",
                  render: row => `${row.achievedCount} / ${row.denominator}`,
                },
                {
                  key: "progress",
                  header: "نسبة التقدم",
                  render: row => (row.progressPercent !== null ? `${row.progressPercent}%` : "غير محتسبة"),
                },
                { key: "revision", header: "المراجعة", render: row => `v${row.revision}` },
              ]}
              getSearchText={row => `${row.id} ${row.childCode} ${row.statusLabel}`}
              getStatus={row =>
                row.denominator === 0
                  ? { label: row.statusLabel, tone: "amber" }
                  : { label: row.statusLabel, tone: "teal" }
              }
              onPrintRow={row =>
                openSpecialistA4PrintCard({
                  moduleCode: "OBS-CHILD",
                  title: `بطاقة ملاحظة طفل نمائية رقم #${row.id}`,
                  schoolName: activeOrgName,
                  statusLabel: row.statusLabel,
                  fields: [
                    { label: "رقم السجل", value: `#${row.id}` },
                    { label: "رمز الطفل المشفر", value: row.childCode },
                    { label: "المؤشرات المتحققة", value: String(row.achievedCount) },
                    { label: "المقام الفعلي (بعد استبعاد لم تتح فرصة)", value: String(row.denominator) },
                    {
                      label: "نسبة التقدم",
                      value: row.progressPercent !== null ? `${row.progressPercent}%` : "غير محتسبة (المقام = 0)",
                    },
                    { label: "التصنيف النمائي", value: row.statusLabel },
                    { label: "رقم المراجعة", value: `v${row.revision}` },
                  ],
                })
              }
            />
            </div>
          )}

          {/* TAB 3: SPED-IEP & Model-18 + AI Draft Approval */}
          {activeTab === "sped-iep" && (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-black text-slate-900">
                      البرنامج التربوي الفردي (SPED-IEP) والتدخل المبكر (نموذج 18)
                    </h2>
                    <p className="text-xs text-slate-600">
                      معزول كلياً عن خطط التطوير الفردية للموظفين (DEV-IND).
                    </p>
                  </div>
                  <span className="rounded-full bg-purple-50 px-2.5 py-0.5 text-[11px] font-bold text-purple-800">
                    SPED-IEP
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-xs font-bold text-slate-700">
                    رمز الطالب
                    <input
                      value={spedStudentCode}
                      onChange={e => setSpedStudentCode(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    المسار التخصصي
                    <select
                      aria-label="المسار التخصصي"
                      value={spedTrack}
                      onChange={e => setSpedTrack(e.target.value as SpedTrack)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    >
                      <option value="learning_disabilities">صعوبات التعلم (بدون نموذج 18)</option>
                      <option value="early_intervention_m18">التدخل المبكر — نموذج 18</option>
                      <option value="early_intervention">التدخل المبكر</option>
                      <option value="iep">برنامج تربوي فردي (IEP)</option>
                      <option value="beh_train">التدريب السلوكي (BEH-TRAIN)</option>
                    </select>
                  </label>
                </div>

                <label className="block text-xs font-bold text-slate-700">
                  ملخص الأسرة والأهداف التربوية
                  <textarea
                    rows={2}
                    value={spedFamilySummary}
                    onChange={e => setSpedFamilySummary(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>

                {showModel18 ? (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
                    <p className="text-xs font-black text-indigo-950">
                      حقول نموذج 18 للتدخل المبكر (نشطة لهذا المسار فقط)
                    </p>
                    <label className="block text-xs font-bold text-indigo-900">
                      أهداف الأسرة — نموذج 18
                      <input
                        value={spedModel18Goals}
                        onChange={e => setSpedModel18Goals(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    مسار صعوبات التعلم / التعليم الفردي: حقول نموذج 18 معطلة ومستبعدة (`model18Fields = null`).
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCreateSpedIep()}
                    disabled={createSpedMutation.isPending || !activeOrgId}
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    حفظ البرنامج التربوي الفردي
                  </button>
                  {spedCreated?.id && (
                    <button
                      type="button"
                      onClick={() => void handleSuggestSpedAi()}
                      disabled={suggestAiMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3.5 py-2 text-xs font-bold text-purple-900 hover:bg-purple-100"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      اقتراح أهداف بالذكاء الاصطناعي (مسودة)
                    </button>
                  )}
                </div>

                {spedAiDraft && (
                  <div className="rounded-lg border border-purple-200 bg-purple-50/70 p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black text-purple-950">
                        {spedAiDraft.approvedBySpecialistUserId
                          ? "معتمد من المختص"
                          : "مسودة مقترحة بالذكاء الاصطناعي — بانتظار اعتماد المختص"}
                      </span>
                      {!spedAiDraft.approvedBySpecialistUserId && (
                        <button
                          type="button"
                          onClick={() => void handleApproveSpedAi()}
                          disabled={approveAiMutation.isPending}
                          className="inline-flex items-center gap-1 rounded-lg bg-purple-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-800"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          اعتماد المختص
                        </button>
                      )}
                    </div>
                    <ul className="list-disc pr-5 space-y-1 text-purple-900">
                      {(spedAiDraft.suggestedGoals ?? []).map((g: string) => (
                        <li key={g}>{g}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {spedMessage && (
                  <p role="status" className="text-xs font-bold text-teal-800">
                    {spedMessage}
                  </p>
                )}
              </section>

              <SpecialistRecordTable
                title="سجلات التربية الخاصة المسجلة (معزولة عن DEV-IND)"
                moduleCode="SPED-IEP"
                rows={spedListQuery.data?.items ?? []}
                isLoading={spedListQuery.isLoading}
                emptyText="لا توجد برامج تربوية فردية (SPED-IEP) مسجلة حاليًا."
                columns={[
                  { key: "id", header: "#", render: row => <span className="font-mono font-bold">#{row.id}</span> },
                  { key: "studentCode", header: "رمز الطالب", render: row => <span className="font-bold">{row.studentCode}</span> },
                  { key: "track", header: "المسار التخصصي", render: row => row.track },
                  {
                    key: "model18",
                    header: "نموذج 18",
                    render: row => (row.model18Fields ? "مفعّل (تدخل مبكر)" : "غير مطبق (null)"),
                  },
                ]}
                getSearchText={row =>
                  `${row.id} ${row.studentCode} ${row.track} ${String(row.familySummary ?? "")}`
                }
                getStatus={row =>
                  row.model18Fields
                    ? { label: "نموذج 18 نشط", tone: "purple" }
                    : { label: row.status || "نشط", tone: "teal" }
                }
                onPrintRow={row =>
                  openSpecialistA4PrintCard({
                    moduleCode: "SPED-IEP",
                    title: `بطاقة برنامج تربوي فردي رقم #${row.id}`,
                    schoolName: activeOrgName,
                    statusLabel: row.status || "نشط",
                    fields: [
                      { label: "رقم السجل", value: `#${row.id}` },
                      { label: "رمز الطالب المشفر", value: row.studentCode },
                      { label: "المسار التخصصي", value: row.track },
                      {
                        label: "نموذج 18 للتدخل المبكر",
                        value: row.model18Fields ? "مفعّل" : "غير مطبق (null)",
                      },
                      {
                        label: "ملخص الأسرة والأهداف التربوية",
                        value: String(row.familySummary ?? "—"),
                      },
                      { label: "العزل النظامي", value: "معزول كليًا عن خطط التطوير للموظفين (DEV-IND)" },
                    ],
                  })
                }
              />
            </div>
          )}

          {/* TAB 4: GIFT-NOM */}
          {activeTab === "gift-nom" && (
            <div className="space-y-5">
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    سجل ورعاية الموهوبين (3 مراحل مستقلة)
                  </h2>
                  <p className="text-xs text-slate-600">
                    الترشيح ← المشاركة الفعلية ← الفوز، مع منع اعتماد فائز غير مشارك (409).
                  </p>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  GIFT-NOM
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الفرصة / المسابقة
                  <input
                    value={giftTitle}
                    onChange={e => setGiftTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  معرف تقرير البرنامج المشترك (PRG-REPORT اختياري)
                  <input
                    value={giftWorkItemId}
                    onChange={e => setGiftWorkItemId(e.target.value)}
                    placeholder="مثال: 101"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-bold text-slate-700">
                  المرشحون (Stage 1)
                  <textarea
                    rows={2}
                    value={giftNomineesRaw}
                    onChange={e => setGiftNomineesRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  المشاركون فعلياً (Stage 2)
                  <textarea
                    rows={2}
                    value={giftParticipantsRaw}
                    onChange={e => setGiftParticipantsRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الفائزون (Stage 3)
                  <textarea
                    rows={2}
                    value={giftWinnersRaw}
                    onChange={e => setGiftWinnersRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => void handleCreateGiftedNomination()}
                disabled={createGiftedMutation.isPending || !activeOrgId}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                اعتماد المراحل وحساب النسب
              </button>

              {giftResult && (
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
                  <div>
                    <span className="text-slate-500">المرشحون: </span>
                    <strong>{giftResult.nomineesCount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">المشاركون: </span>
                    <strong>{giftResult.participantsCount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">نسبة المشاركة: </span>
                    <strong>{giftResult.participationPercent}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">نسبة الفوز: </span>
                    <strong>{giftResult.winPercent}%</strong>
                  </div>
                </div>
              )}

              {giftMessage && (
                <p role="status" className="text-xs font-bold text-teal-800">
                  {giftMessage}
                </p>
              )}
            </section>

            <SpecialistRecordTable
              title="سجل فرص وترشيحات رعاية الموهوبين"
              moduleCode="GIFT-NOM"
              rows={(((giftSummaryQuery.data as any)?.byOpportunity ?? []) as Array<any>).map(
                (opp, idx) => ({ ...opp, id: opp.opportunityKey || idx }),
              )}
              isLoading={giftSummaryQuery.isLoading}
              emptyText="لا توجد فرص أو ترشيحات موهوبين مسجلة حاليًا."
              columns={[
                {
                  key: "opportunityKey",
                  header: "رمز الفرصة",
                  render: row => <span className="font-mono font-bold">{row.opportunityKey}</span>,
                },
                {
                  key: "opportunityTitle",
                  header: "عنوان الفرصة / المسابقة",
                  render: row => <span className="font-bold">{row.opportunityTitle || "فرصة موهوبين"}</span>,
                },
                {
                  key: "counts",
                  header: "مرشحون / مشاركون / فائزون",
                  render: row =>
                    `${row.nomineesCount ?? 0} / ${row.participantsCount ?? 0} / ${row.winnersCount ?? 0}`,
                },
                {
                  key: "rates",
                  header: "نسبة المشاركة / الفوز",
                  render: row => `${row.participationPercent ?? 0}% · ${row.winPercent ?? 0}%`,
                },
              ]}
              getSearchText={row =>
                `${row.opportunityKey ?? ""} ${row.opportunityTitle ?? ""}`
              }
              getStatus={row =>
                (row.winnersCount ?? 0) > 0
                  ? { label: "تم توثيق الفائزين", tone: "emerald" }
                  : (row.participantsCount ?? 0) > 0
                    ? { label: "قيد المشاركة", tone: "teal" }
                    : { label: "مرشحون فقط", tone: "amber" }
              }
              onPrintRow={row =>
                openSpecialistA4PrintCard({
                  moduleCode: "GIFT-NOM",
                  title: `بطاقة ترشيح ورعاية الموهوبين — ${row.opportunityTitle || row.opportunityKey}`,
                  schoolName: activeOrgName,
                  statusLabel:
                    (row.winnersCount ?? 0) > 0
                      ? "تم توثيق الفائزين"
                      : (row.participantsCount ?? 0) > 0
                        ? "قيد المشاركة"
                        : "مرشحون فقط",
                  fields: [
                    { label: "رمز الفرصة", value: String(row.opportunityKey ?? "—") },
                    { label: "عنوان الفرصة / المسابقة", value: String(row.opportunityTitle ?? "—") },
                    { label: "عدد المرشحين (Stage 1)", value: String(row.nomineesCount ?? 0) },
                    { label: "عدد المشاركين فعليًا (Stage 2)", value: String(row.participantsCount ?? 0) },
                    { label: "عدد الفائزين (Stage 3)", value: String(row.winnersCount ?? 0) },
                    { label: "نسبة المشاركة", value: `${row.participationPercent ?? 0}%` },
                    { label: "نسبة الفوز", value: `${row.winPercent ?? 0}%` },
                    {
                      label: "تقرير البرنامج المرتبط (PRG-REPORT)",
                      value: row.workItemId ? `#${row.workItemId}` : "غير مرتبط",
                    },
                  ],
                })
              }
            />
            </div>
          )}

          {activeTab === "health" && (
            <div className="space-y-4" data-testid="specialist-live-health-tab">
              <section className="rounded-2xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0 md:flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                        <HeartPulse className="h-3.5 w-3.5" aria-hidden="true" />
                        منظومة الصحة المدرسية الكاملة (SCH-HEALTH)
                      </span>
                      <span className="rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                        مربوط حيًا بـ MySQL · متوافق 100% مع PDPL
                      </span>
                    </div>
                    <h2 className="mt-2.5 text-lg font-black">
                      بوابة الموجه الصحي والعيادة المدرسية — {activeOrgName}
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-emerald-50/90">
                      حملة الـ 16 حالة عبر رمز QR، الخزنة المشفّرة AES-256-GCM، شارات السلامة الوقائية غير التشخيصية، سجل العيادة وإحالات المركز الصحي (3 أيام)، فحص المقصف (م ن 107) والتصعيد إلى SAFE-LOG، جرد العيادة (HLT-INV)، والخطة المشتركة 1448هـ (25 برنامجًا).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                    <Link
                      href="/support/health"
                      data-testid="specialist-open-school-health-cta"
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#F3DFA2]/50 bg-[#C8A24B] px-5 text-xs font-black text-slate-950 shadow-sm transition hover:bg-[#D5B25E]"
                    >
                      فتح منظومة الصحة المدرسية الكاملة
                    </Link>
                  </div>
                </div>
              </section>

              {schoolHealthOverviewQuery.isLoading ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-600">
                  جارٍ تحميل مؤشرات الصحة المدرسية الحية (المنزوعة الهوية وفق PDPL)...
                </div>
              ) : schoolHealthOverviewQuery.data ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-bold text-slate-600">شارات السلامة الوقائية (PDPL)</p>
                      <p className="mt-1 text-2xl font-black text-[#0D5C46]">
                        {schoolHealthOverviewQuery.data.summary.activeSafetyBadgesCount}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        خالية تمامًا من أي تشخيص طبي
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-bold text-slate-600">زيارات العيادة (آخر 7 أيام)</p>
                      <p className="mt-1 text-2xl font-black text-slate-950">
                        {schoolHealthOverviewQuery.data.summary.clinicVisitsLast7DaysCount}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        الإحالات المتأخرة (+3 أيام): {schoolHealthOverviewQuery.data.summary.overduePhcReferralsCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-bold text-slate-600">التزام المقصف (م ن 107)</p>
                      <p className="mt-1 text-2xl font-black text-[#0D5C46]">
                        {schoolHealthOverviewQuery.data.summary.canteenLatestScorePercent !== null
                          ? `${schoolHealthOverviewQuery.data.summary.canteenLatestScorePercent}%`
                          : "—"}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        تصعيدات SAFE-LOG: {schoolHealthOverviewQuery.data.summary.safeLogEscalationsCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-bold text-slate-600">الخطة المشتركة 1448هـ</p>
                      <p className="mt-1 text-2xl font-black text-slate-950">
                        {schoolHealthOverviewQuery.data.summary.jointPlanCompletedCount} /{" "}
                        {schoolHealthOverviewQuery.data.summary.jointPlanTotal}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        جاهزية المعايير الـ 14: {schoolHealthOverviewQuery.data.summary.standardsReadinessPercent}%
                      </p>
                    </div>
                  </div>

                  {schoolHealthOverviewQuery.data.activeAlerts.length > 0 && (
                    <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
                      <h3 className="text-xs font-black text-amber-950">
                        تنبيهات الصحة المدرسية النشطة (منزوعة الهوية وفق PDPL)
                      </h3>
                      <ul className="space-y-1.5">
                        {schoolHealthOverviewQuery.data.activeAlerts.map((alert) => (
                          <li
                            key={alert.id}
                            className="rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-slate-800"
                          >
                            <strong className="text-slate-950">{alert.titleAr}: </strong>
                            {alert.summaryAr}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
                  اختر المدرسة أعلاه لعرض المؤشرات الحية أو انتقل مباشرةً إلى{" "}
                  <Link href="/support/health" className="font-bold text-[#0D5C46] underline">
                    مساحة الصحة المدرسية الكاملة (/support/health)
                  </Link>
                  .
                </div>
              )}
            </div>
          )}

          {activeTab === "activity" && (
            <div className="space-y-4">
              <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-black text-slate-900">بوابة رائد النشاط الطلابي</h2>
                    <p className="text-xs text-slate-600">
                      إدارة الجماعات والأندية الطلابية، خطة النشاط الفصلية، المسابقات والمناسبات الوطنية، وطباعة التقرير الختامي A4.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openSpecialistA4PrintCard({
                        moduleCode: "ACT-FINAL",
                        title: "التقرير الختامي للنشاط الطلابي والأندية المدرسية",
                        schoolName: activeOrgName,
                        statusLabel: `${actRecords.length} برامج وأندية`,
                        fields: [
                          { label: "إجمالي الأندية والبرامج", value: String(actRecords.length) },
                          { label: "إجمالي المشاركين والمستفيدين", value: String(actRecords.reduce((s, r) => s + r.membersCount, 0)) },
                          { label: "البرامج المنفذة", value: String(actRecords.filter(r => r.status === "منفذ").length) },
                          { label: "ملخص الأنشطة", value: actRecords.map(r => `${r.title} (${r.type} — ${r.membersCount} مشارك)`).join(" | ") },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة التقرير الختامي A4
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <label className="text-xs font-bold text-slate-700 lg:col-span-2">
                    عنوان النادي / البرنامج / المسابقة
                    <input value={actTitle} onChange={e => setActTitle(e.target.value)} placeholder="مثال: جماعة الإذاعة المدرسية، مسابقة تحدي القراءة..." className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    المجال
                    <select value={actType} onChange={e => setActType(e.target.value as any)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
                      <option value="نادي / جماعة طلابية">نادي / جماعة طلابية</option>
                      <option value="خطة النشاط الفصلية">خطة النشاط الفصلية</option>
                      <option value="مسابقة / مناسبة وطنية">مسابقة / مناسبة وطنية</option>
                    </select>
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    المشرف / المنفذ
                    <input value={actSupervisor} onChange={e => setActSupervisor(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    عدد المشاركين
                    <input type="number" min={1} max={5000} value={actMembersCount} onChange={e => setActMembersCount(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <input type="date" value={actDate} onChange={e => setActDate(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
                  <button
                    type="button"
                    onClick={() => {
                      if (!actTitle.trim()) return;
                      setActRecords(prev => [
                        {
                          id: `ACT-${prev.length + 1}`,
                          title: actTitle.trim(),
                          type: actType,
                          supervisor: actSupervisor.trim() || "رائد النشاط",
                          membersCount: Math.max(1, Number(actMembersCount) || 20),
                          date: actDate,
                          status: "قيد التنفيذ",
                        },
                        ...prev,
                      ]);
                      setActTitle("");
                    }}
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                  >
                    إضافة إلى سجل النشاط الطلابي
                  </button>
                </div>
              </section>

              <SpecialistRecordTable
                title="سجل الجماعات والأندية وخطة النشاط الفصلية"
                moduleCode="ACT-PLAN"
                rows={actRecords}
                emptyText="لا توجد أندية أو برامج نشاط مسجلة بعد."
                columns={[
                  { key: "title", header: "النادي / البرنامج", render: row => <span className="font-bold">{row.title}</span> },
                  { key: "type", header: "المجال", render: row => row.type },
                  { key: "supervisor", header: "المشرف", render: row => row.supervisor },
                  { key: "members", header: "المشاركون", render: row => <span className="font-bold text-teal-800">{row.membersCount}</span> },
                  { key: "date", header: "التاريخ", render: row => row.date },
                ]}
                getSearchText={row => `${row.title} ${row.type} ${row.supervisor}`}
                getStatus={row => (row.status === "منفذ" ? { label: "منفذ وموثق", tone: "emerald" } : { label: "قيد التنفيذ", tone: "teal" })}
                onPrintRow={row =>
                  openSpecialistA4PrintCard({
                    moduleCode: "ACT-PLAN",
                    title: `بطاقة نشاط / نادي طلابي — ${row.title}`,
                    schoolName: activeOrgName,
                    statusLabel: row.status,
                    fields: [
                      { label: "اسم النادي / البرنامج", value: row.title },
                      { label: "المجال", value: row.type },
                      { label: "المشرف / المنفذ", value: row.supervisor },
                      { label: "عدد المشاركين", value: String(row.membersCount) },
                      { label: "تاريخ التنفيذ", value: row.date },
                      { label: "حالة التنفيذ", value: row.status },
                    ],
                  })
                }
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

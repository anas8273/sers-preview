import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileText,
  Layers,
  ShieldAlert,
  Users,
} from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";

type TabId = "hub" | "operate" | "minutes" | "calendar" | "wait-duty";

function readInitialTab(): TabId {
  if (typeof window === "undefined") return "hub";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "operate" || tab === "minutes" || tab === "calendar" || tab === "wait-duty") {
    return tab;
  }
  return "hub";
}

export default function LeadershipOpsPage() {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<TabId>(readInitialTab);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  // Operational plan state
  const [planTitle, setPlanTitle] = useState("الخطة التشغيلية للعام 1448هـ");
  const [programTitle, setProgramTitle] = useState("");
  const [goalIdsInput, setGoalIdsInput] = useState("G1,G2");
  const [planMessage, setPlanMessage] = useState<string | null>(null);

  // Meeting minutes state
  const [meetingTitle, setMeetingTitle] = useState("اجتماع لجنة التميز والجودة");
  const [invitedCount, setInvitedCount] = useState(5);
  const [attendeesInput, setAttendeesInput] = useState("أ. عبدالله الشهري، أ. خالد الدوسري، أ. أحمد العتيبي");
  const [decisionText, setDecisionText] = useState("متابعة تنفيذ برامج الخطة التشغيلية");
  const [lastMeetingId, setLastMeetingId] = useState<number | null>(null);
  const [meetingMessage, setMeetingMessage] = useState<string | null>(null);

  // Calendar & curriculum state
  const [currTitle, setCurrTitle] = useState("توزيع منهج لغتي — الفصل الأول");
  const [currWeek, setCurrWeek] = useState(5);
  const [currOldDate, setCurrOldDate] = useState("2026-10-18");
  const [currNewDate, setCurrNewDate] = useState("2026-10-25");
  const [lastCurrPlanId, setLastCurrPlanId] = useState<number | null>(null);
  const [calendarMessage, setCalendarMessage] = useState<string | null>(null);

  // Wait duty state
  const [waitDay, setWaitDay] = useState("الأحد");
  const [waitPeriod, setWaitPeriod] = useState(3);
  const [waitRoom, setWaitRoom] = useState("6/أ");
  const [waitTeacherId, setWaitTeacherId] = useState<number>(0);
  const [waitExecTitle, setWaitExecTitle] = useState("نشاط قرائي موجّه");
  const [waitMessage, setWaitMessage] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<{
    message: string;
    reload: () => Promise<void>;
  } | null>(null);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId ?? orgs[0]?.id;

  const scopeGuardsQuery = trpc.domain.scopeGuards.status.useQuery();
  const principalHubQuery = trpc.domain.roleDiscovery.principalHub.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
  );
  const discoveryQuery = trpc.domain.roleDiscovery.list.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
  );
  const opSummaryQuery = trpc.domain.schoolModules.operationalPlan.getSummary.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) },
  );
  const waitListQuery = trpc.domain.schoolModules.waitDuty.list.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { enabled: Boolean(activeOrgId) },
  );
  const currGetQuery = trpc.domain.schoolModules.curriculumPlan.get.useQuery(
    lastCurrPlanId ? { id: lastCurrPlanId } : { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(lastCurrPlanId || activeOrgId), retry: false },
  );
  const meetingGetQuery = trpc.domain.schoolModules.meetingMinutes.get.useQuery(
    { id: lastMeetingId ?? 0 },
    { enabled: Boolean(lastMeetingId), retry: false },
  );

  const createPlanMutation = trpc.domain.schoolModules.operationalPlan.create.useMutation();
  const linkProgramMutation = trpc.domain.schoolModules.operationalPlan.linkProgram.useMutation();
  const createMinutesMutation = trpc.domain.schoolModules.meetingMinutes.create.useMutation();
  const approveMinutesMutation = trpc.domain.schoolModules.meetingMinutes.approve.useMutation();
  const publishCurrMutation = trpc.domain.schoolModules.curriculumPlan.publish.useMutation();
  const shiftHolidayMutation = trpc.domain.schoolModules.calendar.shiftHoliday.useMutation();
  const assignWaitMutation = trpc.domain.schoolModules.waitDuty.assign.useMutation();
  const submitWaitMutation = trpc.domain.schoolModules.waitDuty.submitExecution.useMutation();

  const discoveryGroups = discoveryQuery.data?.groups ?? [];
  const principalSections = principalHubQuery.data?.sections ?? [];
  const waitItems = waitListQuery.data?.items ?? [];

  const tabItems = useMemo(
    () => [
      { id: "hub" as const, label: "لوحة القيادة والاكتشاف", icon: Layers },
      { id: "operate" as const, label: "الخطة التشغيلية", icon: ClipboardList },
      { id: "minutes" as const, label: "اللجان والمحاضر", icon: Users },
      { id: "calendar" as const, label: "التقويم والمناهج", icon: CalendarDays },
      { id: "wait-duty" as const, label: "سجل الانتظار", icon: Clock3 },
    ],
    [],
  );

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

  const handleCreatePlan = async () => {
    if (!activeOrgId) return;
    setPlanMessage(null);
    setConflictState(null);
    try {
      const res = await createPlanMutation.mutateAsync({
        organizationId: activeOrgId,
        title: planTitle,
        goals: [
          { id: "G1", title: "تحسين نواتج القراءة" },
          { id: "G2", title: "رفع جاهزية الانضباط المدرسي" },
        ],
        programs: [],
      });
      setPlanMessage(`تم إنشاء الخطة (#${res.id}) — النسبة الحالية: ${res.scheduleCompletionLabel}`);
      await opSummaryQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setPlanMessage, "تعذر إنشاء الخطة التشغيلية", async () => {
        await opSummaryQuery.refetch();
      });
    }
  };

  const handleLinkProgram = async () => {
    if (!activeOrgId || !programTitle.trim()) return;
    setPlanMessage(null);
    setConflictState(null);
    try {
      const goalIds = goalIdsInput.split(",").map(s => s.trim()).filter(Boolean);
      const res = await linkProgramMutation.mutateAsync({
        organizationId: activeOrgId,
        programTitle: programTitle.trim(),
        goalIds: goalIds.length ? goalIds : ["G1"],
        due: true,
        executed: false,
      });
      setPlanMessage(
        `تم ربط البرنامج. عدد البرامج الفريدة: ${res.uniqueProgramsCount} · الإنجاز: ${res.scheduleCompletionLabel}`,
      );
      setProgramTitle("");
      await opSummaryQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setPlanMessage, "تعذر ربط البرنامج", async () => {
        await opSummaryQuery.refetch();
      });
    }
  };

  const handleCreateMinutes = async () => {
    if (!activeOrgId) return;
    setMeetingMessage(null);
    setConflictState(null);
    try {
      const actualAttendees = attendeesInput
        .split(/[،,]/)
        .map(s => s.trim())
        .filter(Boolean);
      const res = await createMinutesMutation.mutateAsync({
        organizationId: activeOrgId,
        title: meetingTitle,
        invitedCount,
        actualAttendees,
        decisions: [
          {
            code: "DEC-01",
            text: decisionText,
            assigneeUserId: null,
          },
        ],
      });
      setLastMeetingId(res.id);
      setMeetingMessage(`تم إنشاء المحضر (#${res.id}) بنسبة حضور ${res.attendancePercent}%`);
    } catch (e: any) {
      handleModuleMutationError(e, setMeetingMessage, "تعذر إنشاء المحضر", async () => {
        await Promise.all([principalHubQuery.refetch(), discoveryQuery.refetch()]);
      });
    }
  };

  const handleApproveMinutes = async () => {
    if (!lastMeetingId) return;
    setMeetingMessage(null);
    setConflictState(null);
    try {
      const res = await approveMinutesMutation.mutateAsync({ id: lastMeetingId });
      setMeetingMessage(`تم اعتماد المحضر (نسخة v${res.versionNumber}) بنسبة حضور ${res.attendancePercent}%`);
      await meetingGetQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setMeetingMessage, "تعذر اعتماد المحضر", async () => {
        await meetingGetQuery.refetch();
      });
    }
  };

  const handlePublishCurr = async () => {
    if (!activeOrgId) return;
    setCalendarMessage(null);
    setConflictState(null);
    try {
      const res = await publishCurrMutation.mutateAsync({
        organizationId: activeOrgId,
        title: currTitle,
        weeks: [{ week: currWeek, date: currOldDate, topic: "وحدة دراسية" }],
      });
      setLastCurrPlanId(res.id);
      setCalendarMessage(
        `تم نشر النسخة الثابتة (v${res.publishedVersionId}) وفتح مسودة (#${res.openDraftId})${
          res.holidayWarning ? " — تنبيه: تداخل مع إجازة مدرسية" : ""
        }`,
      );
      await currGetQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setCalendarMessage, "تعذر نشر خطة المنهج", async () => {
        await currGetQuery.refetch();
      });
    }
  };

  const handleShiftHoliday = async () => {
    if (!activeOrgId) return;
    setCalendarMessage(null);
    setConflictState(null);
    try {
      const res = await shiftHolidayMutation.mutateAsync({
        organizationId: activeOrgId,
        week: currWeek,
        oldDate: currOldDate,
        newDate: currNewDate,
      });
      setCalendarMessage(
        `تم ترحيل ${res.shiftedDraftCount} مسودة مفتوحة، مع حفظ ${res.preservedPublishedVersionCount} نسخة منشورة ثابتة.`,
      );
      await currGetQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setCalendarMessage, "تعذر ترحيل موعد التقويم", async () => {
        await currGetQuery.refetch();
      });
    }
  };

  const handleAssignWaitDuty = async () => {
    if (!activeOrgId || !waitTeacherId) return;
    setWaitMessage(null);
    setConflictState(null);
    try {
      const res = await assignWaitMutation.mutateAsync({
        organizationId: activeOrgId,
        day: waitDay,
        period: waitPeriod,
        classRoom: waitRoom,
        teacherUserId: waitTeacherId,
      });
      setWaitMessage(`تم تكليف حصة الانتظار (#${res.id}) بنجاح.`);
      await waitListQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setWaitMessage, "تعذر إسناد حصة الانتظار", async () => {
        await waitListQuery.refetch();
      });
    }
  };

  const handleSubmitWaitExec = async (dutyId: number) => {
    setWaitMessage(null);
    setConflictState(null);
    try {
      const res = await submitWaitMutation.mutateAsync({
        dutyId,
        idempotencyKey: `ui-exec-${dutyId}`,
        activityTitle: waitExecTitle,
      });
      setWaitMessage(`تم توثيق تنفيذ حصة الانتظار (#${res.dutyId}) — الحالة: ${res.status}`);
      await waitListQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setWaitMessage, "تعذر توثيق تنفيذ الانتظار", async () => {
        await waitListQuery.refetch();
      });
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900" dir="rtl">
      <AppSidebar />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="mr-12 min-w-0 lg:mr-0">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="mb-2 inline-flex min-h-10 items-center gap-1.5 text-xs font-bold text-teal-700 hover:underline"
              >
                <ArrowRight className="h-4 w-4" /> العودة للرئيسية
              </button>
              <h1 className="text-xl font-black sm:text-2xl" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                إدارة العمليات والقيادة المدرسية
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                سجلات مترابطة للخطة التشغيلية ومحاضر اللجان والتقويم المدرسي وحصص الانتظار
              </p>
            </div>
            {orgs.length > 0 && (
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                <span>المدرسة:</span>
                <select
                  value={activeOrgId ?? ""}
                  onChange={e => setSelectedOrgId(Number(e.target.value) || undefined)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                >
                  {orgs.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <nav role="tablist" className="mb-6 flex flex-wrap gap-2" aria-label="أقسام العمليات المدرسية">
            {tabItems.map(tab => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setConflictState(null);
                    setActiveTab(tab.id);
                  }}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                    selected
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-teal-300"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {orgsQuery.error && (
            <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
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
              className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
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
              className="mb-5"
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

          {activeTab === "hub" && (
            <div className="space-y-6">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="mb-3 text-base font-bold text-slate-900">
                  مداخل قيادة المدرسة الستة
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {principalSections.map(sec => (
                    <button
                      key={sec.key}
                      type="button"
                      onClick={() => navigate(sec.route)}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-right transition hover:border-teal-400 hover:bg-teal-50/40"
                    >
                      <span className="text-sm font-bold text-slate-900">{sec.title}</span>
                      <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-teal-800 border border-teal-200">
                        {sec.countLabel}
                      </span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="mb-3 text-base font-bold text-slate-900">اكتشاف الأعمال حسب الدور</h2>
                {discoveryGroups.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                    لا توجد مهام أو تكليفات مدرسية نشطة في هذه المدرسة حاليًا.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {discoveryGroups.map(group => (
                      <div key={`${group.rolePackId}-${group.assignmentId ?? "base"}`} className="rounded-xl border border-slate-200 p-4">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-sm font-bold text-teal-900">{group.titleAr}</span>
                          <span className="text-[11px] text-slate-500">{group.rolePackId}</span>
                        </div>
                        <div className="space-y-2">
                          {group.items.map(item => (
                            <div
                              key={item.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                            >
                              <span className="font-semibold text-slate-800">{item.titleAr}</span>
                              <div className="flex items-center gap-2">
                                <span className="rounded-full bg-teal-50 px-2 py-0.5 font-bold text-teal-800 border border-teal-200">
                                  {item.denominatorBadge}
                                </span>
                                <span className="text-slate-500">{item.moduleCode}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {scopeGuardsQuery.data && (
                <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 text-xs text-amber-950">
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldAlert className="h-4 w-4 text-amber-700" />
                    <span>حدود النطاق والأنظمة المجاورة ({scopeGuardsQuery.data.excluded.join(" · ")})</span>
                  </div>
                  <p className="mt-1 leading-6">
                    البطاقة 12-6 (نور) محجوبة ({scopeGuardsQuery.data.card12_6}) · المدفوعات الحية معطّلة.
                  </p>
                </section>
              )}
            </div>
          )}

          {activeTab === "operate" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold">الخطة التشغيلية السنوية</h2>
                {opSummaryQuery.data && (
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-teal-50 px-3 py-1 font-bold text-teal-900 border border-teal-200">
                      نسبة الإنجاز: {opSummaryQuery.data.scheduleCompletionLabel}
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">
                      البرامج الفريدة: {opSummaryQuery.data.uniqueProgramsCount}
                    </span>
                    <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-800">
                      جاهزية السلامة: {opSummaryQuery.data.safetyReadiness.statusLabel}
                    </span>
                  </div>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الخطة
                  <input
                    value={planTitle}
                    onChange={e => setPlanTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={!activeOrgId || createPlanMutation.isPending}
                    onClick={() => void handleCreatePlan()}
                    className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    إنشاء / تحديث خطة تشغيلية
                  </button>
                </div>
              </div>
              <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
                <label className="text-xs font-bold text-slate-700">
                  اسم البرنامج
                  <input
                    value={programTitle}
                    onChange={e => setProgramTitle(e.target.value)}
                    placeholder="مثال: نادي القراءة"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  رموز الأهداف (مفصولة بفاصلة)
                  <input
                    value={goalIdsInput}
                    onChange={e => setGoalIdsInput(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={!activeOrgId || !programTitle.trim() || linkProgramMutation.isPending}
                    onClick={() => void handleLinkProgram()}
                    className="min-h-10 rounded-xl border border-teal-700 bg-white px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                  >
                    ربط برنامج بالأهداف
                  </button>
                </div>
              </div>
              {planMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {planMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "minutes" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">محاضر اللجان والاجتماعات</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الاجتماع
                  <input
                    value={meetingTitle}
                    onChange={e => setMeetingTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  عدد المدعوين
                  <input
                    type="number"
                    min={1}
                    value={invitedCount}
                    onChange={e => setInvitedCount(Number(e.target.value) || 1)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700 sm:col-span-2">
                  الحاضرون فعليًا (مفصولون بفاصلة)
                  <input
                    value={attendeesInput}
                    onChange={e => setAttendeesInput(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700 sm:col-span-2">
                  نص القرار
                  <input
                    value={decisionText}
                    onChange={e => setDecisionText(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!activeOrgId || createMinutesMutation.isPending}
                  onClick={() => void handleCreateMinutes()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  حفظ مسودة المحضر
                </button>
                {lastMeetingId && (
                  <button
                    type="button"
                    disabled={approveMinutesMutation.isPending}
                    onClick={() => void handleApproveMinutes()}
                    className="min-h-10 rounded-xl border border-teal-700 px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                  >
                    اعتماد المحضر وتثبيت النسخة
                  </button>
                )}
              </div>
              {meetingGetQuery.data && (
                <div className="rounded-xl bg-slate-50 p-3 text-xs">
                  <p className="font-bold">
                    {meetingGetQuery.data.title} — نسبة الحضور: {meetingGetQuery.data.attendancePercent}%
                  </p>
                  <p className="mt-1 text-slate-600">
                    النسخ المعتمدة: {meetingGetQuery.data.frozenVersions.length}
                  </p>
                </div>
              )}
              {meetingMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {meetingMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "calendar" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">التقويم المدرسي وتوزيع المنهج</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الخطة الدراسية
                  <input
                    value={currTitle}
                    onChange={e => setCurrTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  رقم الأسبوع
                  <input
                    type="number"
                    min={1}
                    value={currWeek}
                    onChange={e => setCurrWeek(Number(e.target.value) || 1)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  التاريخ قبل الترحيل
                  <input
                    value={currOldDate}
                    onChange={e => setCurrOldDate(e.target.value)}
                    dir="ltr"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  التاريخ الجديد بعد الإجازة
                  <input
                    value={currNewDate}
                    onChange={e => setCurrNewDate(e.target.value)}
                    dir="ltr"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!activeOrgId || publishCurrMutation.isPending}
                  onClick={() => void handlePublishCurr()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  نشر نسخة ثابتة وفتح مسودة
                </button>
                <button
                  type="button"
                  disabled={!activeOrgId || shiftHolidayMutation.isPending}
                  onClick={() => void handleShiftHoliday()}
                  className="min-h-10 rounded-xl border border-teal-700 px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                >
                  ترحيل إجازة للمسودات المفتوحة
                </button>
              </div>
              {currGetQuery.data && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <p className="font-bold text-slate-900">النسخة المنشورة (ثابتة)</p>
                    <p className="mt-1 text-slate-600">
                      {currGetQuery.data.publishedVersion.weeks
                        .map(w => `أسبوع ${w.week}: ${w.date}`)
                        .join(" · ") || "لا توجد أسابيع"}
                    </p>
                  </div>
                  <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3 text-xs">
                    <p className="font-bold text-teal-900">المسودة المفتوحة</p>
                    <p className="mt-1 text-slate-700">
                      {currGetQuery.data.openDraft.weeks
                        .map(w => `أسبوع ${w.week}: ${w.date}`)
                        .join(" · ") || "لا توجد أسابيع"}
                    </p>
                    {currGetQuery.data.openDraft.calendarChangeNotice && (
                      <p className="mt-2 font-semibold text-amber-900">
                        {currGetQuery.data.openDraft.calendarChangeNotice}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {calendarMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {calendarMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "wait-duty" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">سجل الانتظار المشترك (الوكيل ↔ المعلم)</h2>
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="text-xs font-bold text-slate-700">
                  اليوم
                  <select
                    value={waitDay}
                    onChange={e => setWaitDay(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
                  >
                    <option value="الأحد">الأحد</option>
                    <option value="الاثنين">الاثنين</option>
                    <option value="الثلاثاء">الثلاثاء</option>
                    <option value="الأربعاء">الأربعاء</option>
                    <option value="الخميس">الخميس</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الحصة
                  <input
                    type="number"
                    min={1}
                    value={waitPeriod}
                    onChange={e => setWaitPeriod(Number(e.target.value) || 1)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الفصل
                  <input
                    value={waitRoom}
                    onChange={e => setWaitRoom(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  معرف المعلم
                  <input
                    type="number"
                    min={1}
                    value={waitTeacherId || ""}
                    onChange={e => setWaitTeacherId(Number(e.target.value) || 0)}
                    placeholder="userId"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!activeOrgId || !waitTeacherId || assignWaitMutation.isPending}
                  onClick={() => void handleAssignWaitDuty()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  إسناد حصة انتظار
                </button>
                <input
                  value={waitExecTitle}
                  onChange={e => setWaitExecTitle(e.target.value)}
                  placeholder="عنوان النشاط المنفذ"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              {waitItems.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                  لا توجد حصص انتظار مسجلة حاليًا.
                </p>
              ) : (
                <div className="space-y-2">
                  {waitItems.map((item: any) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-teal-700" />
                        <span className="font-bold">
                          {item.day ?? ""} · حصة {item.period ?? ""} · فصل {item.classRoom ?? ""}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                          {item.status}
                        </span>
                      </div>
                      {item.status === "assigned" ? (
                        <button
                          type="button"
                          onClick={() => void handleSubmitWaitExec(item.id)}
                          className="min-h-9 rounded-lg bg-slate-900 px-3 py-1 text-xs font-bold text-white hover:bg-slate-800"
                        >
                          توثيق التنفيذ
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" /> تم التوثيق
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {waitMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {waitMessage}
                </p>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

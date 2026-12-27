import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileDown,
  FileText,
  Layers,
  Printer,
  ShieldAlert,
  Users,
} from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";

type TabId = "hub" | "operate" | "minutes" | "calendar" | "wait-duty" | "supervision";

function readInitialTab(): TabId {
  if (typeof window === "undefined") return "hub";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "operate" || tab === "minutes" || tab === "calendar" || tab === "wait-duty" || tab === "supervision") {
    return tab;
  }
  return "hub";
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ROLE_LABELS_AR: Record<string, string> = {
  owner: "مدير المدرسة",
  admin: "وكيل / إداري",
  reviewer: "مراجع",
  member: "معلم / عضو",
};

function openLeadershipA4Export(opts: {
  mode: "pdf" | "print";
  moduleCode: "SCH-OPERATE" | "MTG-MINUTES";
  title: string;
  schoolName: string;
  frozenBadge: string;
  fields: Array<{ label: string; value: string }>;
  notes?: string[];
}) {
  if (typeof window === "undefined") return;
  const printWin = window.open("", "_blank");
  if (!printWin) return;
  printWin.opener = null;
  const nowStr = new Date().toLocaleString("ar-SA");
  const rowsHtml = opts.fields
    .map(f => `<tr><th>${escapeHtml(f.label)}</th><td>${escapeHtml(f.value || "—")}</td></tr>`)
    .join("");
  const notesHtml =
    opts.notes && opts.notes.length > 0
      ? `<div class="notes"><strong>تفاصيل وملاحظات معتمدة:</strong><ul>${opts.notes
          .map(n => `<li>${escapeHtml(n)}</li>`)
          .join("")}</ul></div>`
      : "";
  const pdfTip =
    opts.mode === "pdf"
      ? `<div class="tip">للحفظ كملف PDF رسمي A4: اختر «حفظ بتنسيق PDF / Save as PDF» من نافذة الطباعة.</div>`
      : "";
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(opts.title)} — ${escapeHtml(opts.moduleCode)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 18px; background: #fff; direction: rtl; }
    .no-print { display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-bottom: 14px; flex-wrap: wrap; }
    .no-print button { padding: 8px 14px; border-radius: 8px; border: 1px solid #0f766e; background: #0f766e; color: #fff; font-weight: 700; cursor: pointer; font-family: inherit; }
    .no-print button.secondary { background: #fff; color: #0f172a; border-color: #cbd5e1; }
    .tip { background: #f0fdfa; border: 1px solid #99f6e4; color: #115e59; border-radius: 8px; padding: 8px 12px; font-size: 11px; margin-bottom: 12px; }
    .sheet { border: 1.5px solid #0f766e; border-radius: 12px; padding: 20px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 14px; }
    .header h1 { margin: 0; font-size: 18px; color: #0f172a; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #475569; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #f0fdfa; color: #115e59; border: 1px solid #99f6e4; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 9px 10px; text-align: right; vertical-align: top; }
    th { width: 32%; background: #f8fafc; font-weight: 700; color: #334155; }
    .notes { margin-top: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; font-size: 12px; }
    .notes ul { margin: 6px 0 0; padding-right: 18px; }
    .footer { margin-top: 24px; display: flex; justify-content: space-between; font-size: 11px; color: #475569; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
    @media print { .no-print, .tip { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="no-print">
    <button type="button" onclick="window.print()">${opts.mode === "pdf" ? "حفظ PDF رسمي (A4)" : "طباعة A4"}</button>
    <button type="button" class="secondary" onclick="window.close()">إغلاق</button>
  </div>
  ${pdfTip}
  <div class="sheet">
    <div class="header">
      <div>
        <h1>${escapeHtml(opts.title)}</h1>
        <p>المدرسة: ${escapeHtml(opts.schoolName)} · الوثيقة الرسمية: ${escapeHtml(opts.moduleCode)}</p>
      </div>
      <span class="badge">${escapeHtml(opts.frozenBadge)}</span>
    </div>
    <table><tbody>${rowsHtml}</tbody></table>
    ${notesHtml}
    <div class="footer">
      <span>تاريخ التصدير: ${escapeHtml(nowStr)}</span>
      <span>اعتماد مدير المدرسة: ____________________</span>
    </div>
  </div>
  <script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 180); });</script>
</body>
</html>`;
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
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
  const [attendeesInput, setAttendeesInput] = useState("");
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
  const [waitManualMode, setWaitManualMode] = useState(false);
  const [waitExecTitle, setWaitExecTitle] = useState("نشاط قرائي موجّه");
  const [waitMessage, setWaitMessage] = useState<string | null>(null);

  // A29 / X006: Read ?assignmentId= notification deep link
  const requestedAssignmentId = useMemo(() => {
    if (typeof window === "undefined") return null;
    const raw = new URLSearchParams(window.location.search).get("assignmentId");
    if (!raw || !/^[1-9]\d*$/.test(raw.trim())) return null;
    return Number(raw.trim());
  }, []);

  // P8.1: Supervision roster starts clean (no hardcoded fake demo teachers) and hydrates from real school data
  const [rosterEntries, setRosterEntries] = useState<
    Array<{ id: string; day: string; shift: string; zone: string; supervisor: string; notes: string }>
  >([]);
  const [rosterDay, setRosterDay] = useState("الثلاثاء");
  const [rosterShift, setRosterShift] = useState("الفسحة الأولى");
  const [rosterZone, setRosterZone] = useState("الفناء الداخلي");
  const [rosterSupervisor, setRosterSupervisor] = useState("");

  const [slipType, setSlipType] = useState<"بطاقة تأخر صباحي" | "بطاقة استئذان وخروج مبكر">("بطاقة تأخر صباحي");
  const [slipStudentCode, setSlipStudentCode] = useState("STU-01");
  const [slipGrade, setSlipGrade] = useState("السادس الابتدائي");
  const [slipTime, setSlipTime] = useState("07:25 صباحاً");
  const [slipReason, setSlipReason] = useState("تأخر عن الطابور الصباحي — تم التوجيه");

  const [msgTemplate, setMsgTemplate] = useState<"tardy" | "absence" | "excellence" | "meeting">("excellence");
  const [msgStudentRef, setMsgStudentRef] = useState("ابنكم/ابنتكم");
  const [msgExtraDetail, setMsgExtraDetail] = useState("تقديراً لانضباطه وتميزه الدراسي خلال هذا الأسبوع");
  const [msgCopied, setMsgCopied] = useState(false);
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

  // A29 / X006: Load user's assignments when ?assignmentId= deep link is present
  const myAssignmentsQuery = trpc.assignment.listMine.useQuery(undefined, {
    enabled: Boolean(requestedAssignmentId),
    retry: false,
  });
  const orgAssignmentsQuery = trpc.assignment.listByOrg.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const focusedAssignment = useMemo(() => {
    if (!requestedAssignmentId) return null;
    const mine = myAssignmentsQuery.data ?? [];
    const byOrg = orgAssignmentsQuery.data ?? [];
    return (
      mine.find(a => a.id === requestedAssignmentId) ??
      byOrg.find(a => a.id === requestedAssignmentId) ??
      null
    );
  }, [requestedAssignmentId, myAssignmentsQuery.data, orgAssignmentsQuery.data]);

  useEffect(() => {
    if (focusedAssignment && selectedOrgId === undefined) {
      setSelectedOrgId(focusedAssignment.organizationId);
    }
  }, [focusedAssignment, selectedOrgId]);

  // Persist user-entered supervision roster scoped by activeOrgId (real school persistence, zero demo defaults)
  useEffect(() => {
    if (!activeOrgId || typeof window === "undefined") {
      setRosterEntries([]);
      return;
    }
    try {
      const saved = window.localStorage.getItem(`sers_supervision_roster_org_${activeOrgId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setRosterEntries(parsed);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setRosterEntries([]);
  }, [activeOrgId]);

  useEffect(() => {
    if (!activeOrgId || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        `sers_supervision_roster_org_${activeOrgId}`,
        JSON.stringify(rosterEntries),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [activeOrgId, rosterEntries]);

  const builtParentMessage = useMemo(() => {
    const school = activeOrgName || "إدارة المدرسة";
    if (msgTemplate === "tardy") {
      return `السلام عليكم ورحمة الله وبركاته،\nولي الأمر الفاضل، نفيدكم بتأخر ${msgStudentRef} عن الاصطفاف الصباحي اليوم. نأمل تعاونكم في الحضور المبكر حفاظاً على التحصيل الدراسي.\nمع تحيات ${school}.`;
    }
    if (msgTemplate === "absence") {
      return `السلام عليكم ورحمة الله وبركاته،\nولي الأمر الفاضل، نحيطكم علماً بتغيّب ${msgStudentRef} عن الدراسة اليوم. نرجو تزويد المدرسة بالعذر الرسمي عبر القنوات المدرسية المعتمدة.\nمع تحيات ${school}.`;
    }
    if (msgTemplate === "meeting") {
      return `السلام عليكم ورحمة الله وبركاته،\nولي الأمر الفاضل، يسر ${school} دعوتكم لحضور لقاء أولياء الأمور (${msgExtraDetail || "وفق الموعد المعلن"}) لتعزيز الشراكة الأسرية ومتابعة تقدم ${msgStudentRef}.\nمع خالص التقدير.`;
    }
    return `السلام عليكم ورحمة الله وبركاته،\nولي الأمر الفاضل، تتقدم ${school} بخالص الشكر والتقدير لـ ${msgStudentRef} ${msgExtraDetail ? `(${msgExtraDetail})` : ""}. نفخر بتميزه ونتمنى له دوام التوفيق.\nمع تحيات ${school}.`;
  }, [msgTemplate, msgStudentRef, msgExtraDetail, activeOrgName]);

  const orgMembersQuery = trpc.account.members.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const reviewersQuery = trpc.reviewSupport.reviewers.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const orgMembers = useMemo(() => {
    const map = new Map<number, { userId: number; name: string; role: string }>();
    for (const m of orgMembersQuery.data ?? []) {
      if (m.status === "active") {
        map.set(m.userId, { userId: m.userId, name: m.name || `عضو #${m.userId}`, role: m.role });
      }
    }
    for (const r of reviewersQuery.data ?? []) {
      if (!map.has(r.userId)) {
        map.set(r.userId, { userId: r.userId, name: r.name || `عضو #${r.userId}`, role: r.role });
      }
    }
    return Array.from(map.values());
  }, [orgMembersQuery.data, reviewersQuery.data]);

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
      { id: "supervision" as const, label: "المناوبة والتأخر والتواصل", icon: Printer },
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

          {requestedAssignmentId !== null && (
            <section
              role="region"
              aria-label="التكليف المرتبط بالإشعار"
              data-focused-assignment-id={requestedAssignmentId}
              className={`mb-5 rounded-2xl border p-4 text-xs leading-6 ${
                focusedAssignment
                  ? "border-teal-300 bg-teal-50 text-teal-950"
                  : myAssignmentsQuery.isLoading || orgAssignmentsQuery.isLoading
                    ? "border-slate-200 bg-white text-slate-700"
                    : "border-amber-300 bg-amber-50 text-amber-950"
              }`}
            >
              {focusedAssignment ? (
                <div className="space-y-1">
                  <p className="font-bold">
                    التكليف المحدد (#{focusedAssignment.id}): {focusedAssignment.title || focusedAssignment.rolePackId}
                  </p>
                  <p>
                    الحالة: <strong>{focusedAssignment.status === "active" ? "سارٍ" : focusedAssignment.status === "revoked" ? "ملغى" : focusedAssignment.status}</strong>
                    {" · "}الفترة: {String(focusedAssignment.startsAt).slice(0, 10)} إلى {String(focusedAssignment.endsAt).slice(0, 10)}
                  </p>
                </div>
              ) : myAssignmentsQuery.isLoading || orgAssignmentsQuery.isLoading ? (
                <p>جارٍ تحميل تفاصيل التكليف #{requestedAssignmentId}...</p>
              ) : (
                <p role="alert" className="font-bold">
                  تعذر العثور على التكليف المطلوب (#{requestedAssignmentId})؛ ربما أُلغي أو أُعيد إسناده أو لا تملك صلاحية عرضه.
                </p>
              )}
            </section>
          )}

          {needsSchoolSelection && (
            <section
              role="status"
              aria-label="يلزم اختيار المدرسة"
              className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
            >
              <p className="font-bold">لديك عضوية نشطة في أكثر من مدرسة — يرجى اختيار المدرسة صراحةً أولًا</p>
              <p className="mt-1">لا يتم اختيار أول مدرسة تلقائيًا لمنع تداخل الخطط والتكاليف بين المدارس.</p>
            </section>
          )}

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
                <div className="flex flex-wrap items-end gap-2">
                  <button
                    type="button"
                    disabled={!activeOrgId || createPlanMutation.isPending}
                    onClick={() => void handleCreatePlan()}
                    className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    إنشاء / تحديث خطة تشغيلية
                  </button>
                  <button
                    type="button"
                    disabled={!activeOrgId}
                    onClick={() =>
                      openLeadershipA4Export({
                        mode: "pdf",
                        moduleCode: "SCH-OPERATE",
                        title: `الخطة التشغيلية السنوية — ${planTitle}`,
                        schoolName: activeOrgName,
                        frozenBadge: "نسخة رسمية مجمدة (SCH-OPERATE)",
                        fields: [
                          { label: "عنوان الخطة التشغيلية", value: planTitle },
                          {
                            label: "نسبة إنجاز الجدول",
                            value: opSummaryQuery.data?.scheduleCompletionLabel ?? "قيد الإعداد",
                          },
                          {
                            label: "عدد البرامج الفريدة",
                            value: String(opSummaryQuery.data?.uniqueProgramsCount ?? 0),
                          },
                          {
                            label: "جاهزية الأمن والسلامة",
                            value: opSummaryQuery.data?.safetyReadiness?.statusLabel ?? "—",
                          },
                          { label: "رموز الأهداف المعتمدة", value: goalIdsInput || "G1,G2" },
                        ],
                      })
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-700 bg-white px-3.5 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                  >
                    <FileDown className="h-4 w-4" />
                    تصدير PDF رسمي
                  </button>
                  <button
                    type="button"
                    disabled={!activeOrgId}
                    onClick={() =>
                      openLeadershipA4Export({
                        mode: "print",
                        moduleCode: "SCH-OPERATE",
                        title: `الخطة التشغيلية السنوية — ${planTitle}`,
                        schoolName: activeOrgName,
                        frozenBadge: "نسخة رسمية مجمدة (SCH-OPERATE)",
                        fields: [
                          { label: "عنوان الخطة التشغيلية", value: planTitle },
                          {
                            label: "نسبة إنجاز الجدول",
                            value: opSummaryQuery.data?.scheduleCompletionLabel ?? "قيد الإعداد",
                          },
                          {
                            label: "عدد البرامج الفريدة",
                            value: String(opSummaryQuery.data?.uniqueProgramsCount ?? 0),
                          },
                          {
                            label: "جاهزية الأمن والسلامة",
                            value: opSummaryQuery.data?.safetyReadiness?.statusLabel ?? "—",
                          },
                          { label: "رموز الأهداف المعتمدة", value: goalIdsInput || "G1,G2" },
                        ],
                      })
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Printer className="h-4 w-4" />
                    طباعة A4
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
                <button
                  type="button"
                  disabled={!activeOrgId}
                  onClick={() => {
                    const data = meetingGetQuery.data;
                    const frozenCount = data?.frozenVersions?.length ?? 0;
                    openLeadershipA4Export({
                      mode: "pdf",
                      moduleCode: "MTG-MINUTES",
                      title: `محضر اجتماع رسمي — ${data?.title ?? meetingTitle}`,
                      schoolName: activeOrgName,
                      frozenBadge:
                        frozenCount > 0
                          ? `نسخة معتمدة مجمدة (v${frozenCount})`
                          : "مسودة محضر رسمي",
                      fields: [
                        { label: "عنوان الاجتماع", value: data?.title ?? meetingTitle },
                        { label: "عدد المدعوين", value: String(invitedCount) },
                        { label: "الحاضرون فعليًا", value: attendeesInput || "—" },
                        {
                          label: "نسبة الحضور",
                          value:
                            data?.attendancePercent !== undefined
                              ? `${data.attendancePercent}%`
                              : "تُحسب عند الحفظ",
                        },
                        { label: "نص القرار المعتمد", value: decisionText || "—" },
                        { label: "عدد النسخ المعتمدة المجمدة", value: String(frozenCount) },
                      ],
                    });
                  }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-700 bg-white px-3.5 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                >
                  <FileDown className="h-4 w-4" />
                  تصدير PDF رسمي
                </button>
                <button
                  type="button"
                  disabled={!activeOrgId}
                  onClick={() => {
                    const data = meetingGetQuery.data;
                    const frozenCount = data?.frozenVersions?.length ?? 0;
                    openLeadershipA4Export({
                      mode: "print",
                      moduleCode: "MTG-MINUTES",
                      title: `محضر اجتماع رسمي — ${data?.title ?? meetingTitle}`,
                      schoolName: activeOrgName,
                      frozenBadge:
                        frozenCount > 0
                          ? `نسخة معتمدة مجمدة (v${frozenCount})`
                          : "مسودة محضر رسمي",
                      fields: [
                        { label: "عنوان الاجتماع", value: data?.title ?? meetingTitle },
                        { label: "عدد المدعوين", value: String(invitedCount) },
                        { label: "الحاضرون فعليًا", value: attendeesInput || "—" },
                        {
                          label: "نسبة الحضور",
                          value:
                            data?.attendancePercent !== undefined
                              ? `${data.attendancePercent}%`
                              : "تُحسب عند الحفظ",
                        },
                        { label: "نص القرار المعتمد", value: decisionText || "—" },
                        { label: "عدد النسخ المعتمدة المجمدة", value: String(frozenCount) },
                      ],
                    });
                  }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Printer className="h-4 w-4" />
                  طباعة A4
                </button>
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
                  المعلم المكلف بالانتظار
                  {orgMembers.length > 0 && !waitManualMode ? (
                    <select
                      aria-label="المعلم المكلف بالانتظار"
                      value={waitTeacherId ? String(waitTeacherId) : ""}
                      onChange={e => {
                        if (e.target.value === "__manual__") {
                          setWaitManualMode(true);
                          return;
                        }
                        setWaitTeacherId(Number(e.target.value) || 0);
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
                    >
                      <option value="">اختر المعلم من منسوبي المدرسة...</option>
                      {orgMembers.map(member => (
                        <option key={member.userId} value={member.userId}>
                          {member.name} ({ROLE_LABELS_AR[member.role] ?? member.role}) — #{member.userId}
                        </option>
                      ))}
                      <option value="__manual__">إدخال معرف رقمي يدويًا...</option>
                    </select>
                  ) : (
                    <div className="mt-1 space-y-1">
                      <input
                        type="number"
                        min={1}
                        value={waitTeacherId || ""}
                        onChange={e => setWaitTeacherId(Number(e.target.value) || 0)}
                        placeholder="userId"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                      />
                      {orgMembers.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setWaitManualMode(false)}
                          className="text-[11px] font-bold text-teal-700 hover:underline"
                        >
                          العودة إلى قائمة منسوبي المدرسة
                        </button>
                      )}
                    </div>
                  )}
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

          {activeTab === "supervision" && (
            <div className="space-y-5">
              {/* 1. Daily Supervision Roster */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-black text-slate-900">جدول المناوبة والإشراف اليومي</h2>
                    <p className="text-xs text-slate-500">توزيع المشرفين على الفترات والساحات مع طباعة جدول رسمي A4.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openLeadershipA4Export({
                        mode: "print",
                        moduleCode: "SCH-OPERATE",
                        title: "جدول المناوبة والإشراف اليومي",
                        schoolName: activeOrgName,
                        frozenBadge: `${rosterEntries.length} فترات مناوبة`,
                        fields: rosterEntries.map(r => ({
                          label: `${r.day} — ${r.shift}`,
                          value: `${r.supervisor} · الموقع: ${r.zone}${r.notes ? ` (${r.notes})` : ""}`,
                        })),
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة جدول المناوبة A4
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <select value={rosterDay} onChange={e => setRosterDay(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
                    {["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"].map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <input value={rosterShift} onChange={e => setRosterShift(e.target.value)} placeholder="الفترة (اصطفاف / فسحة / انصراف)" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  <input value={rosterZone} onChange={e => setRosterZone(e.target.value)} placeholder="الموقع (ساحة / بوابة / دور)" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  <div className="flex gap-1.5">
                    <input value={rosterSupervisor} onChange={e => setRosterSupervisor(e.target.value)} placeholder="اسم المعلم المناوب" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!rosterSupervisor.trim()) return;
                        setRosterEntries(prev => [
                          ...prev,
                          { id: `DUTY-${prev.length + 1}`, day: rosterDay, shift: rosterShift.trim() || "المناوبة", zone: rosterZone.trim() || "الساحة", supervisor: rosterSupervisor.trim(), notes: "" },
                        ]);
                        setRosterSupervisor("");
                      }}
                      className="shrink-0 rounded-lg bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800"
                    >
                      إضافة
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-right text-xs">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th className="border-b px-3 py-2 font-bold">اليوم</th>
                        <th className="border-b px-3 py-2 font-bold">الفترة</th>
                        <th className="border-b px-3 py-2 font-bold">الموقع</th>
                        <th className="border-b px-3 py-2 font-bold">المشرف المناوب</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rosterEntries.map(entry => (
                        <tr key={entry.id}>
                          <td className="px-3 py-2 font-bold">{entry.day}</td>
                          <td className="px-3 py-2">{entry.shift}</td>
                          <td className="px-3 py-2">{entry.zone}</td>
                          <td className="px-3 py-2 font-semibold text-teal-800">{entry.supervisor}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 2. Printable Morning Tardiness / Early-Exit Slip */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <h2 className="text-base font-black text-slate-900">بطاقة تأخر صباحي / استئذان خروج مبكر (قابلة للطباعة)</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="text-xs font-bold text-slate-700">
                    نوع البطاقة
                    <select value={slipType} onChange={e => setSlipType(e.target.value as any)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
                      <option value="بطاقة تأخر صباحي">بطاقة تأخر صباحي</option>
                      <option value="بطاقة استئذان وخروج مبكر">بطاقة استئذان وخروج مبكر</option>
                    </select>
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    الرمز الطلابي / الاسم
                    <input value={slipStudentCode} onChange={e => setSlipStudentCode(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    الصف / الفصل
                    <input value={slipGrade} onChange={e => setSlipGrade(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    الوقت
                    <input value={slipTime} onChange={e => setSlipTime(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                </div>
                <label className="block text-xs font-bold text-slate-700">
                  السبب / التوجيه
                  <input value={slipReason} onChange={e => setSlipReason(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    openLeadershipA4Export({
                      mode: "print",
                      moduleCode: "SCH-OPERATE",
                      title: slipType,
                      schoolName: activeOrgName,
                      frozenBadge: new Date().toLocaleDateString("ar-SA"),
                      fields: [
                        { label: "نوع الإجراء", value: slipType },
                        { label: "الرمز الطلابي / الطالب", value: slipStudentCode },
                        { label: "الصف / الفصل", value: slipGrade },
                        { label: "الوقت المسجل", value: slipTime },
                        { label: "السبب والتوجيه", value: slipReason },
                        { label: "توقيع الوكيل / المناوب", value: "________________________" },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  <Printer className="h-3.5 w-3.5" />
                  طباعة البطاقة الرسمية A4
                </button>
              </section>

              {/* 3. School Parent Message Builder (no phone storage, neutral school wording) */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-black text-slate-900">منشئ رسائل أولياء الأمور المدرسية</h2>
                    <p className="text-xs text-slate-500">
                      يصيغ رسالة مدرسية جاهزة للنسخ أو الإرسال اليدوي عبر واتساب دون تخزين أي أرقام جوالات أو حسابات لأولياء الأمور.
                    </p>
                  </div>
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-bold text-emerald-800">
                    لا يحفظ أرقام أو حسابات
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs font-bold text-slate-700">
                    نوع الرسالة المدرسية
                    <select value={msgTemplate} onChange={e => setMsgTemplate(e.target.value as any)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
                      <option value="excellence">شكر وتهنئة بالتميز</option>
                      <option value="tardy">إشعار تأخر صباحي</option>
                      <option value="absence">إشعار غياب يومي</option>
                      <option value="meeting">دعوة لقاء أولياء الأمور</option>
                    </select>
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    صفة الطالب في الرسالة
                    <input value={msgStudentRef} onChange={e => setMsgStudentRef(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    تفصيل مختصر (اختياري)
                    <input value={msgExtraDetail} onChange={e => setMsgExtraDetail(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
                  </label>
                </div>
                <textarea readOnly aria-label="نص رسالة ولي الأمر الجاهزة للنسخ" rows={4} value={builtParentMessage} className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-6 text-slate-800" />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(builtParentMessage);
                      setMsgCopied(true);
                      setTimeout(() => setMsgCopied(false), 2000);
                    }}
                    className="min-h-11 rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    {msgCopied ? "تم نسخ نص الرسالة ✓" : "نسخ نص الرسالة المدرسية"}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(builtParentMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center rounded-lg border border-emerald-700 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  >
                    فتح في واتساب (wa.me) دون حفظ الرقم
                  </a>
                </div>
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

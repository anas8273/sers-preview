import { useEffect, useState } from "react";
import { Building2, CalendarDays, Download, KeyRound, Loader2, LogOut, Plus, Puzzle, ShieldCheck, UserRound } from "lucide-react";
import { Link, useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import SharedDeviceSessionBanner from "@/components/SharedDeviceSessionBanner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";
import {
  hasLegacyPlaintextUserRecord,
  readLegacyPlaintextUserRecord,
  removeLegacyPlaintextUserRecord,
  privateLocalStorage,
} from "@/lib/private-browser-storage";
import { prepareSchoolLogo } from "@/lib/report-logo";
import { useUserStore } from "@/stores/userStore";
import {
  EDUCATOR_ROLE_KEYS,
  formatBeneficiaryPlural,
  formatEducatorRoleLabel,
  normalizeEducatorGender,
  normalizeEducatorRoleKey,
  type EducatorGender,
  type EducatorRoleKey,
} from "@shared/arabic-grammar";
import { hasForbiddenMinistryClaim, type ReportIdentity } from "@shared/report-appearance";
import { ROLE_PACK_LIST, type AcceptedRolePackId } from "@shared/role-pack-registry";

type Role = "owner" | "admin" | "reviewer" | "member";
const roleLabels: Record<Role, string> = { owner: "مالك", admin: "مدير", reviewer: "مراجع", member: "عضو" };
const statusLabels = { active: "نشط", invited: "دعوة بانتظار القبول", suspended: "موقوف", left: "عضوية مسحوبة" };
const field = "mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";
const button = "rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50";

type LegacyImportStatus = "none" | "available" | "importing" | "imported" | "preserved" | "error";

function isLegacyUserSnapshot(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !("state" in parsed)) return false;
    const state = (parsed as { state?: unknown }).state;
    return Boolean(state && typeof state === "object"
      && "personalInfo" in state && "profile" in state
      && typeof (state as { personalInfo?: unknown }).personalInfo === "object"
      && typeof (state as { profile?: unknown }).profile === "object");
  } catch {
    return false;
  }
}

function SchoolMembers({ organizationId, owner }: { organizationId: number; owner: boolean }) {
  const utils = trpc.useUtils();
  const members = trpc.account.members.useQuery({ organizationId }, { retry: false });
  const [targetId, setTargetId] = useState("");
  const [role, setRole] = useState<Role>("member");
  const refresh = async () => { await Promise.all([utils.account.members.invalidate(), utils.account.overview.invalidate(), utils.domain.organization.listMine.invalidate(), utils.domain.work.list.invalidate(), utils.domain.asset.list.invalidate()]); };
  const invite = trpc.account.inviteMember.useMutation({ onSuccess: async () => { setTargetId(""); await refresh(); } });
  const change = trpc.account.setMember.useMutation({ onSuccess: refresh });
  const availableRoles: Role[] = owner ? ["owner", "admin", "reviewer", "member"] : ["reviewer", "member"];
  return <div className="mt-5 border-t border-slate-100 pt-5">
    <h3 className="text-sm font-bold">أعضاء المدرسة</h3>
    <p className="mt-2 text-xs leading-6 text-slate-500">اطلب من العضو معرّف حسابه الظاهر في هذه الصفحة. تظهر الدعوة داخل حسابه وتحتاج قبوله.</p>
    <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); invite.mutate({ organizationId, targetUserId: Number(targetId), role }); }}>
      <label className="min-w-40 flex-1 text-xs font-bold">معرّف الحساب<input aria-label="معرّف الحساب المدعو" type="number" min="1" required value={targetId} onChange={e => setTargetId(e.target.value)} className={field} /></label>
      <label className="min-w-32 text-xs font-bold">الدور<select aria-label="دور العضو المدعو" value={role} onChange={e => setRole(e.target.value as Role)} className={field}>{availableRoles.map(item => <option key={item} value={item}>{roleLabels[item]}</option>)}</select></label>
      <button className={button} disabled={invite.isPending || !Number.isSafeInteger(Number(targetId)) || Number(targetId) < 1}>إضافة دعوة</button>
    </form>
    {members.isLoading && <p className="mt-3 text-xs">جارٍ تحميل الأعضاء…</p>}
    {(members.error || invite.error || change.error) && <p role="alert" className="mt-3 text-sm text-red-700">{members.error?.message || invite.error?.message || change.error?.message}</p>}
    <div className="mt-4 space-y-3">{members.data?.map(member => <div key={`${member.id}-${member.role}-${member.status}`} className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3">
      <div className="min-w-40 flex-1"><p className="text-sm font-bold">{member.name || `حساب ${member.userId}`}</p><p className="mt-1 text-xs text-slate-500">معرّف {member.userId} · {statusLabels[member.status]}</p></div>
      <select aria-label={`دور الحساب ${member.userId}`} disabled={change.isPending || (!owner && ["owner", "admin"].includes(member.role)) || member.status === "invited"} value={member.role} className="rounded-lg border border-slate-200 p-2 text-xs" onChange={e => change.mutate({ organizationId, membershipId: member.id, role: e.target.value as Role, status: member.status === "invited" ? "suspended" : member.status })}>
        {(owner || ["owner", "admin"].includes(member.role) ? ["owner", "admin", "reviewer", "member"] as Role[] : availableRoles).map(item => <option key={item} value={item}>{roleLabels[item]}</option>)}
      </select>
      {(owner || !["owner", "admin"].includes(member.role)) && <>
        {member.status === "active" && <button className="text-xs font-bold text-amber-800" disabled={change.isPending} onClick={() => change.mutate({ organizationId, membershipId: member.id, role: member.role, status: "suspended" })}>إيقاف</button>}
        {(member.status === "suspended" || member.status === "left") && (member.invitationAccepted
          ? <button className="text-xs font-bold text-teal-800" disabled={change.isPending} onClick={() => change.mutate({ organizationId, membershipId: member.id, role: member.role, status: "active" })}>إعادة التفعيل</button>
          : <button className="text-xs font-bold text-teal-800" disabled={invite.isPending} onClick={() => invite.mutate({ organizationId, targetUserId: member.userId, role: member.role })}>إعادة الدعوة</button>)}
        {member.status !== "left" && <button className="text-xs font-bold text-red-700" disabled={change.isPending} onClick={() => change.mutate({ organizationId, membershipId: member.id, role: member.role, status: "left" })}>{member.status === "invited" ? "إلغاء الدعوة" : "سحب العضوية"}</button>}
      </>}
    </div>)}</div>
  </div>;
}

function SchoolReportIdentityForm({
  school,
}: {
  school: {
    id: number;
    name: string;
    reportIdentity?: ReportIdentity | null;
    educationOffice?: string | null;
  };
}) {
  const utils = trpc.useUtils();
  const [schoolName, setSchoolName] = useState(school.reportIdentity?.schoolName ?? school.name);
  const [schoolPrincipal, setSchoolPrincipal] = useState(school.reportIdentity?.schoolPrincipal ?? "");
  const [educationOffice, setEducationOffice] = useState(school.educationOffice ?? "");
  const [ministryLogo, setMinistryLogo] = useState(Boolean(school.reportIdentity?.ministryLogo));
  const [schoolLogoPng, setSchoolLogoPng] = useState<string | undefined>(school.reportIdentity?.schoolLogoPng);
  const [logoError, setLogoError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setSchoolName(school.reportIdentity?.schoolName ?? school.name);
    setSchoolPrincipal(school.reportIdentity?.schoolPrincipal ?? "");
    setEducationOffice(school.educationOffice ?? "");
    setMinistryLogo(Boolean(school.reportIdentity?.ministryLogo));
    setSchoolLogoPng(school.reportIdentity?.schoolLogoPng);
  }, [school.id, school.name, school.reportIdentity, school.educationOffice]);

  const forbiddenClaim =
    hasForbiddenMinistryClaim(schoolName) ||
    hasForbiddenMinistryClaim(schoolPrincipal) ||
    hasForbiddenMinistryClaim(educationOffice);

  const saveIdentity = trpc.account.saveReportIdentity.useMutation({
    onSuccess: async res => {
      setSavedNotice(true);
      const currentPrincipal = useUserStore.getState().personalInfo.principalName;
      if (!currentPrincipal?.trim() && res.schoolPrincipal) {
        useUserStore.getState().setPersonalInfo({ principalName: res.schoolPrincipal });
      }
      await Promise.all([
        utils.account.overview.invalidate(),
        utils.domain.organization.listMine.invalidate(),
      ]);
    },
  });

  const handleLogoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLogoError("");
    setSavedNotice(false);
    try {
      const encoded = await prepareSchoolLogo(file);
      setSchoolLogoPng(encoded);
    } catch {
      setLogoError("تعذّر قبول الشعار؛ اختر صورة PNG صالحة بحجم لا يتجاوز 2 ميجابايت.");
    }
  };

  return (
    <div className="mt-5 border-t border-slate-100 pt-5">
      <h3 className="text-sm font-bold text-slate-900">الهوية الرسمية للتقارير والوثائق المدرسية</h3>
      <p className="mt-1 text-xs leading-6 text-slate-500">
        تُحفظ هذه البيانات على مستوى المدرسة لتعبئة التقارير والنماذج الجديدة تلقائيًا في الحقول الفارغة دون إعادة إدخال.
      </p>
      <form
        className="mt-3 space-y-3"
        onSubmit={e => {
          e.preventDefault();
          if (forbiddenClaim) return;
          setSavedNotice(false);
          saveIdentity.mutate({
            organizationId: school.id,
            version: "1",
            schoolName: schoolName.trim() || undefined,
            schoolPrincipal: schoolPrincipal.trim() || undefined,
            educationOffice: educationOffice.trim() || undefined,
            ministryLogo,
            ...(schoolLogoPng ? { schoolLogoPng } : {}),
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-bold text-slate-700">
            اسم المدرسة في الترويسة
            <input
              aria-label={`اسم المدرسة في الترويسة ${school.id}`}
              value={schoolName}
              onChange={e => {
                setSavedNotice(false);
                setSchoolName(e.target.value);
              }}
              placeholder="مثال: مدرسة السهل التجريبية"
              className={field}
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            اسم مدير / مديرة المدرسة
            <input
              aria-label={`اسم مدير المدرسة ${school.id}`}
              value={schoolPrincipal}
              onChange={e => {
                setSavedNotice(false);
                setSchoolPrincipal(e.target.value);
              }}
              placeholder="مثال: أ. عبدالله الشهري"
              className={field}
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            مكتب التعليم / الإدارة التعليمية
            <input
              aria-label={`مكتب التعليم ${school.id}`}
              value={educationOffice}
              onChange={e => {
                setSavedNotice(false);
                setEducationOffice(e.target.value);
              }}
              placeholder="مثال: تعليم السهل"
              className={field}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
            <input
              type="checkbox"
              checked={ministryLogo}
              onChange={e => {
                setSavedNotice(false);
                setMinistryLogo(e.target.checked);
              }}
            />
            تضمين شعار الوزارة في المخرجات المدرسية
          </label>
          <label className="text-xs font-bold text-slate-700">
            شعار المدرسة (PNG)
            <input
              type="file"
              accept="image/png"
              aria-label={`رفع شعار المدرسة ${school.id}`}
              onChange={e => void handleLogoFile(e)}
              className="mt-1 block text-xs"
            />
          </label>
        </div>

        {forbiddenClaim && (
          <p role="alert" className="text-xs font-semibold text-red-700">
            لا يجوز إدراج ادعاء «معتمد من الوزارة» أو «معتمد من وزارة التعليم» في هوية المدرسة.
          </p>
        )}
        {logoError && <p role="alert" className="text-xs text-red-700">{logoError}</p>}
        {saveIdentity.error && <p role="alert" className="text-xs text-red-700">{saveIdentity.error.message}</p>}
        {savedNotice && !saveIdentity.error && (
          <p role="status" className="text-xs font-semibold text-teal-800">
            تم حفظ هوية المدرسة الرسمية ومزامنتها للتعبئة التلقائية.
          </p>
        )}

        <button
          type="submit"
          disabled={saveIdentity.isPending || forbiddenClaim}
          className={button}
        >
          {saveIdentity.isPending ? "جارٍ الحفظ…" : "حفظ هوية المدرسة"}
        </button>
      </form>
    </div>
  );
}

const ASSIGNMENT_STATUS_LABELS: Record<string, string> = {
  active: "نشط",
  expired: "منتهٍ",
  revoked: "مسحوب",
  reassigned: "أُعيد إسناده",
  archived: "مؤرشف",
  draft: "مسودة",
};

function SchoolAssignments({ organizationId }: { organizationId: number }) {
  const utils = trpc.useUtils();
  const assignmentsQuery = trpc.assignment.listByOrg.useQuery({ organizationId }, { retry: false });
  const membersQuery = trpc.account.members.useQuery({ organizationId }, { retry: false });
  const activeMembers = (membersQuery.data ?? []).filter(m => m.status === "active");

  const today = new Date().toISOString().slice(0, 10);
  const in90Days = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);

  const [assigneeUserId, setAssigneeUserId] = useState("");
  const [rolePackId, setRolePackId] = useState<AcceptedRolePackId>(ROLE_PACK_LIST[0]!.id);
  const [title, setTitle] = useState("");
  const [decisionNumber, setDecisionNumber] = useState("");
  const [startsAt, setStartsAt] = useState(today);
  const [endsAt, setEndsAt] = useState(in90Days);
  const [stage, setStage] = useState("");
  const [grade, setGrade] = useState("");
  const [subject, setSubject] = useState("");
  const [reassignTargetId, setReassignTargetId] = useState<number | null>(null);
  const [reassignMemberId, setReassignMemberId] = useState("");

  const refreshAssignments = async () => {
    await Promise.all([
      utils.assignment.listByOrg.invalidate(),
      utils.assignment.listMine.invalidate(),
      utils.domain.roleDiscovery.invalidate(),
    ]);
  };

  const createMutation = trpc.assignment.create.useMutation({
    onSuccess: async () => {
      setTitle("");
      setDecisionNumber("");
      setStage("");
      setGrade("");
      setSubject("");
      await refreshAssignments();
    },
  });

  const reassignMutation = trpc.assignment.reassign.useMutation({
    onSuccess: async () => {
      setReassignTargetId(null);
      setReassignMemberId("");
      await refreshAssignments();
    },
  });

  const revokeMutation = trpc.assignment.revoke.useMutation({
    onSuccess: refreshAssignments,
  });

  const archiveMutation = trpc.assignment.archive.useMutation({
    onSuccess: refreshAssignments,
  });

  return (
    <div className="mt-5 border-t border-slate-100 pt-5">
      <h3 className="text-sm font-bold text-slate-900">التكليفات المدرسية المستقلة</h3>
      <p className="mt-1 text-xs leading-6 text-slate-500">
        أسند الأدوار والتكليفات المؤقتة لأعضاء المدرسة مع رقم قرار وتاريخ بدء وانتهاء. يتوقف التعديل تلقائيًا بعد انتهاء المدة مع حفظ الإسناد التاريخي.
      </p>

      <form
        className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
        onSubmit={e => {
          e.preventDefault();
          const targetId = Number(assigneeUserId || activeMembers[0]?.userId);
          if (!Number.isSafeInteger(targetId) || targetId < 1) return;
          const scopeJson =
            stage.trim() || grade.trim() || subject.trim()
              ? {
                  ...(stage.trim() ? { stage: stage.trim() } : {}),
                  ...(grade.trim() ? { grade: grade.trim() } : {}),
                  ...(subject.trim() ? { subject: subject.trim() } : {}),
                }
              : undefined;
          createMutation.mutate({
            organizationId,
            assigneeUserId: targetId,
            rolePackId,
            title: title.trim() || undefined,
            decisionNumber: decisionNumber.trim() || undefined,
            startsAt: new Date(`${startsAt}T00:00:00Z`),
            endsAt: new Date(`${endsAt}T23:59:59Z`),
            scopeJson,
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-bold text-slate-700">
            العضو المكلف
            <select
              aria-label={`العضو المكلف ${organizationId}`}
              value={assigneeUserId || String(activeMembers[0]?.userId ?? "")}
              onChange={e => setAssigneeUserId(e.target.value)}
              className={field}
            >
              {activeMembers.map(m => (
                <option key={m.userId} value={m.userId}>
                  {m.name || `حساب ${m.userId}`}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            حزمة الدور / التكليف
            <select
              aria-label={`حزمة الدور ${organizationId}`}
              value={rolePackId}
              onChange={e => setRolePackId(e.target.value as AcceptedRolePackId)}
              className={field}
            >
              {ROLE_PACK_LIST.map(pack => (
                <option key={pack.id} value={pack.id}>
                  {pack.titleAr}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            رقم القرار (اختياري)
            <input
              aria-label={`رقم قرار التكليف ${organizationId}`}
              value={decisionNumber}
              onChange={e => setDecisionNumber(e.target.value)}
              placeholder="مثال: DEC-1448-12"
              className={field}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-bold text-slate-700">
            مسمى التكليف (اختياري)
            <input
              aria-label={`مسمى التكليف ${organizationId}`}
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="مثال: منسق الموهوبين للمرحلة الابتدائية"
              className={field}
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            بداية التكليف
            <input
              type="date"
              required
              aria-label={`بداية التكليف ${organizationId}`}
              value={startsAt}
              onChange={e => setStartsAt(e.target.value)}
              className={field}
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            نهاية التكليف
            <input
              type="date"
              required
              min={startsAt}
              aria-label={`نهاية التكليف ${organizationId}`}
              value={endsAt}
              onChange={e => setEndsAt(e.target.value)}
              className={field}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-bold text-slate-700">
            المرحلة (اختياري)
            <input value={stage} onChange={e => setStage(e.target.value)} className={field} />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الصف (اختياري)
            <input value={grade} onChange={e => setGrade(e.target.value)} className={field} />
          </label>
          <label className="text-xs font-bold text-slate-700">
            المادة (اختياري)
            <input value={subject} onChange={e => setSubject(e.target.value)} className={field} />
          </label>
        </div>

        <button
          type="submit"
          disabled={createMutation.isPending || activeMembers.length === 0}
          className={button}
        >
          {createMutation.isPending ? "جارٍ الإصدار…" : "إصدار تكليف مدرسي"}
        </button>
      </form>

      {(assignmentsQuery.error || createMutation.error || reassignMutation.error || revokeMutation.error || archiveMutation.error) && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {assignmentsQuery.error?.message ||
            createMutation.error?.message ||
            reassignMutation.error?.message ||
            revokeMutation.error?.message ||
            archiveMutation.error?.message}
        </p>
      )}

      <div className="mt-3 space-y-2">
        {(assignmentsQuery.data ?? []).map(assign => {
          const effective = assign.effectiveStatus ?? assign.status;
          return (
            <div
              key={assign.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"
            >
              <div>
                <p className="text-xs font-bold text-slate-900">
                  {assign.rolePackTitleAr} — {assign.assigneeName || `حساب ${assign.assigneeUserId}`}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {assign.decisionNumber ? `قرار ${assign.decisionNumber} · ` : ""}
                  {String(assign.startsAt).slice(0, 10)} ← {String(assign.endsAt).slice(0, 10)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid={effective === "archived" ? `assignment-archived-badge-${assign.id}` : undefined}
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    effective === "archived"
                      ? "bg-slate-800 text-white"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {ASSIGNMENT_STATUS_LABELS[effective] ?? effective}
                </span>
                {effective === "active" && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setReassignTargetId(assign.id);
                        setReassignMemberId(String(activeMembers[0]?.userId ?? ""));
                      }}
                      className="min-h-11 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-900 hover:bg-teal-100"
                    >
                      إعادة إسناد
                    </button>
                    <button
                      type="button"
                      disabled={revokeMutation.isPending}
                      onClick={() => revokeMutation.mutate({ assignmentId: assign.id })}
                      className="min-h-11 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                    >
                      سحب التكليف
                    </button>
                  </>
                )}
                {effective !== "draft" && effective !== "archived" && (
                  <button
                    type="button"
                    data-testid="assignment-archive-btn"
                    disabled={archiveMutation.isPending}
                    onClick={() =>
                      archiveMutation.mutate({
                        assignmentId: assign.id,
                        reason: "أرشفة التكليف المكتمل مع حفظ الأعمال المعتمدة",
                      })
                    }
                    className="min-h-11 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                  >
                    أرشفة التكليف
                  </button>
                )}
              </div>
              {reassignTargetId === assign.id && (
                <div className="mt-2 flex w-full flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                  <select
                    aria-label={`المكلف البديل ${assign.id}`}
                    value={reassignMemberId}
                    onChange={e => setReassignMemberId(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  >
                    {activeMembers.map(m => (
                      <option key={m.userId} value={m.userId}>
                        {m.name || `حساب ${m.userId}`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={reassignMutation.isPending || !reassignMemberId}
                    onClick={() =>
                      reassignMutation.mutate({
                        assignmentId: assign.id,
                        newAssigneeUserId: Number(reassignMemberId),
                      })
                    }
                    className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    تأكيد إعادة الإسناد
                  </button>
                  <button
                    type="button"
                    onClick={() => setReassignTargetId(null)}
                    className="text-xs text-slate-600"
                  >
                    إلغاء
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function AccountHub() {
  const [location] = useLocation();
  const { user, logout, loading: authLoading } = useAuth();
  const [logoutError, setLogoutError] = useState("");
  const [legacyImportStatus, setLegacyImportStatus] = useState<LegacyImportStatus>(() => hasLegacyPlaintextUserRecord() ? "available" : "none");
  const [legacyImportError, setLegacyImportError] = useState("");
  const utils = trpc.useUtils();
  const overview = trpc.account.overview.useQuery(undefined, { retry: false, enabled: Boolean(user) });
  const years = trpc.account.academicYears.useQuery(undefined, { retry: false, enabled: Boolean(user) });
  const myAssignments = trpc.assignment.listMine.useQuery(undefined, { retry: false, enabled: Boolean(user) });
  const [schoolName, setSchoolName] = useState("");
  const [scope, setScope] = useState("personal");
  const [yearLabel, setYearLabel] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [terms, setTerms] = useState([{ label: "الفصل الأول", startsOn: "", endsOn: "" }]);
  const personalInfo = useUserStore(state => state.personalInfo);
  const profile = useUserStore(state => state.profile);
  const setPersonalInfo = useUserStore(state => state.setPersonalInfo);
  const setProfile = useUserStore(state => state.setProfile);
  const activeGender = normalizeEducatorGender(personalInfo.gender);
  const activeRoleKey = normalizeEducatorRoleKey(personalInfo.roleKey);
  const [profileSavedNotice, setProfileSavedNotice] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState("");
  const [confirmLegacyImportOpen, setConfirmLegacyImportOpen] = useState(false);
  const [exportSavedNotice, setExportSavedNotice] = useState(false);
  const refresh = async () => { await Promise.all([utils.account.overview.invalidate(), utils.domain.organization.listMine.invalidate(), utils.account.academicYears.invalidate()]); };
  const createSchool = trpc.account.createSchool.useMutation({ onSuccess: async () => { setSchoolName(""); await refresh(); } });
  const accept = trpc.account.acceptInvitation.useMutation({ onSuccess: refresh });
  const createYear = trpc.account.createAcademicYear.useMutation({ onSuccess: async () => { setYearLabel(""); await utils.account.academicYears.invalidate(); } });
  const exportMyData = trpc.account.exportMyData.useMutation({
    onSuccess: bundle => {
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `sers-account-export-${bundle.user.id}-${bundle.exportedAt.slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      // Defer revocation so Safari/Firefox finish streaming the Blob download cleanly
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setExportSavedNotice(true);
    },
  });
  const manageable = overview.data?.schools.filter(s => s.status === "active" && ["owner", "admin"].includes(s.role)) ?? [];
  const executeLegacyProfileImport = async () => {
    setConfirmLegacyImportOpen(false);
    setLegacyImportStatus("importing");
    setLegacyImportError("");
    let sourceRemoved = false;
    try {
      const raw = readLegacyPlaintextUserRecord();
      if (!raw || !isLegacyUserSnapshot(raw)) throw new Error("تعذر التحقق من بنية النسخة القديمة");
      // Commit ciphertext in the current server-provided account scope first.
      await privateLocalStorage.setItemDurably("sers-user", raw);
      await privateLocalStorage.flush();
      try {
        removeLegacyPlaintextUserRecord();
        sourceRemoved = true;
        setLegacyImportStatus("imported");
      } catch {
        // The encrypted copy is safe; retaining the source is preferable to a
        // silent delete when browser storage removal is unavailable.
        setLegacyImportStatus("preserved");
      }
      await useUserStore.persist.rehydrate();
    } catch (error) {
      setLegacyImportStatus(sourceRemoved ? "imported" : "error");
      setLegacyImportError(sourceRemoved ? "" : (error instanceof Error ? error.message : "تعذر حفظ النسخة القديمة بأمان"));
    }
  };
  const handleConfirmSaveLocalPreferences = async () => {
    setProfileSaveError("");
    setProfileSavedNotice(false);
    try {
      await privateLocalStorage.flush();
      setProfileSavedNotice(true);
    } catch {
      setProfileSaveError("تعذّر حفظ التفضيلات في خزنة الجهاز الآن. أعد المحاولة.");
    }
  };
  if (!user) return <div dir="rtl" className="min-h-screen bg-slate-50 pb-24 dark:bg-slate-950 dark:text-slate-100"><AppSidebar currentPath={location} /><main className="px-4 py-8 lg:mr-72"><h1 className="mr-12 text-3xl font-black text-slate-950 dark:text-slate-100 lg:mr-0">الحساب والمدرسة</h1>{authLoading ? <Loader2 aria-label="جارٍ التحميل" className="mt-6 animate-spin" /> : <a href={getLoginUrl()} className="mt-6 inline-flex rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white">تسجيل الدخول</a>}</main></div>;
  return <div dir="rtl" className="min-h-screen bg-slate-50 pb-24 dark:bg-slate-950 dark:text-slate-100 lg:pb-8">
    <AppSidebar currentPath={location} />
    <main className="lg:mr-72"><div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header className="mr-12 lg:mr-0"><p className="text-xs font-bold text-teal-700 dark:text-teal-400">الهوية والملكية</p><h1 className="mt-2 text-3xl font-black text-slate-950 dark:text-slate-100">الحساب والمدرسة</h1><p className="mt-3 text-sm leading-7 text-slate-500 dark:text-slate-400">عضويات واضحة وسنوات دراسية مستقلة تحفظ أعمال كل عام في سياقها.</p></header>
      {user ? <div><button type="button" disabled={authLoading} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800" onClick={() => { setLogoutError(""); void logout().catch(() => setLogoutError("تعذر إنهاء الجلسة الآن. أعد المحاولة حتى يكتمل تسجيل الخروج.")); }}><LogOut className="h-4 w-4" />تسجيل الخروج</button>{logoutError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{logoutError}</p>}</div> : !authLoading && <a href={getLoginUrl()} className="inline-flex rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white">تسجيل الدخول</a>}
      <SharedDeviceSessionBanner userId={user.id} onLogout={logout} />
      {legacyImportStatus !== "none" && legacyImportStatus !== "imported" && <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-800/60 dark:bg-amber-950/40" aria-live="polite"><h2 className="font-bold text-amber-950 dark:text-amber-200">نسخة محلية قديمة متاحة</h2><p className="mt-2 text-sm leading-7 text-amber-900 dark:text-amber-100/90">لا ننسب هذه النسخة تلقائيًا لأي حساب ولا نعرض محتواها قبل موافقتك. إذا كانت تخص هذا الحساب، يمكنك نسخها إلى الخزنة المشفرة المرتبطة بجلسة الدخول. تبقى النسخة الأصلية حتى ينجح الحفظ.</p>{legacyImportStatus === "available" && <button type="button" className={`${button} mt-3 bg-amber-800`} onClick={() => setConfirmLegacyImportOpen(true)}>مراجعة واستيراد النسخة بموافقتي</button>}{legacyImportStatus === "importing" && <p role="status" className="mt-3 text-sm">جارٍ حفظ النسخة المشفرة بأمان...</p>}{legacyImportStatus === "preserved" && <p role="status" className="mt-3 text-sm">حُفظت النسخة المشفرة، وتعذر حذف الأصل؛ بقي الأصل دون حذف صامت.</p>}{legacyImportStatus === "error" && <p role="alert" className="mt-3 text-sm text-red-800 dark:text-red-400">{legacyImportError || "تعذر الاستيراد؛ بقيت النسخة القديمة دون تغيير."}</p>}</section>}
      <AlertDialog open={confirmLegacyImportOpen} onOpenChange={setConfirmLegacyImportOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>تأكيد استيراد النسخة المحلية القديمة</AlertDialogTitle>
            <AlertDialogDescription>
              لا يمكن إثبات مالك النسخة المحلية القديمة تلقائيًا. هل تؤكد أنها تخص هذا الحساب وتريد نسخها إلى الخزنة المشفرة؟ لن تُحذف النسخة الأصلية إلا بعد نجاح الحفظ المشفر.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-start gap-2">
            <AlertDialogAction onClick={() => void executeLegacyProfileImport()} className="bg-amber-800 text-white hover:bg-amber-900">
              نعم، استيراد إلى الخزنة المشفرة
            </AlertDialogAction>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {overview.isLoading && <Loader2 aria-label="جارٍ التحميل" className="animate-spin" />}
      {overview.error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">تعذر تحميل الحساب. سجل الدخول ثم أعد المحاولة.</p>}
      {overview.data && (
        <section
          data-testid="account-profile-card"
          className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900/90"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <UserRound className="h-7 w-7 text-teal-700 dark:text-teal-400" />
              <div>
                <h2 className="font-bold text-slate-950 dark:text-slate-100">{overview.data.user.name || "حسابي"}</h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">معرّف حسابك: <strong className="text-slate-900 dark:text-slate-100">{overview.data.user.id}</strong></p>
                {overview.data.user.email && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400" dir="ltr">{overview.data.user.email}</p>}
              </div>
            </div>
            <button
              type="button"
              disabled={exportMyData.isPending}
              onClick={() => {
                setExportSavedNotice(false);
                exportMyData.mutate();
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200 dark:hover:bg-teal-900/60"
            >
              {exportMyData.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              تصدير نسخة كاملة من بياناتي الشخصية (JSON)
            </button>
          </div>
          {exportSavedNotice && !exportMyData.error && (
            <p role="status" className="mt-2 text-xs font-semibold text-teal-800 dark:text-teal-300">تم تجهيز وتنزيل حزمة بياناتك الشخصية (JSON) بنجاح.</p>
          )}
          {exportMyData.error && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-400">{exportMyData.error.message}</p>}
        </section>
      )}
      <section
        data-testid="account-privacy-center-card"
        aria-labelledby="account-privacy-center-heading"
        className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 dark:border-emerald-800/60 dark:bg-emerald-950/40"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46] text-white">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="account-privacy-center-heading" className="font-bold text-slate-950 dark:text-slate-100">
                مركز الخصوصية وحقوق البيانات (PDPL)
              </h2>
              <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                تصدير بياناتك الشخصية بصيغة JSON أو ZIP، وإدارة طلب حذف الحساب بمهلة تراجع 30 يومًا، ومراجعة حقوقك النظامية.
              </p>
            </div>
          </div>
          <Link
            href="/account/privacy"
            data-testid="account-privacy-center-link"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#094736] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46]"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            إدارة الخصوصية وحقوق بياناتي
          </Link>
        </div>
      </section>
      <section
        data-testid="account-s10b-launch-hub"
        aria-label="بوابة الفوترة وتأسيس المدرسة وحوكمة الذكاء الاصطناعي"
        className="grid gap-4 md:grid-cols-3"
      >
        <article className="flex flex-col justify-between rounded-2xl border border-[#C8A24B]/50 bg-gradient-to-l from-[#FFFDF7] to-white p-5 shadow-xs dark:border-amber-700/50 dark:from-slate-900 dark:to-slate-900/90">
          <div>
            <span className="inline-flex rounded-full bg-[#063330] px-2.5 py-0.5 text-[10px] font-extrabold text-[#F3DFA2]">
              الفوترة و ZATCA · أرشيف فارس
            </span>
            <h2 className="mt-2 text-sm font-black text-[#063330] dark:text-slate-100">
              الاشتراكات والفواتير الضريبية
            </h2>
            <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
              إدارة اشتراكك، مهلة السماح 21 يومًا، أرشيف شواهد فارس الدائم، الدفع عبر ميسّر وتمارا وأمر الشراء، وتنزيل فواتير ZATCA PDF.
            </p>
          </div>
          <Link
            href="/billing"
            data-testid="account-billing-card-link"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-extrabold text-white transition hover:bg-[#094736]"
          >
            فتح بوابة الفوترة
          </Link>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-[#B7CEB8]/80 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900/90">
          <div>
            <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
              6 خطوات · 30 دقيقة
            </span>
            <h2 className="mt-2 text-sm font-black text-[#063330] dark:text-slate-100">
              معالج تأسيس المدرسة في 30 دقيقة
            </h2>
            <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
              خطوات مرشدة لتفعيل ملف المدرسة، الأدوار الـ 18، التوقيت والأذان، حملة الصحة QR، سياسة PDPL، وخط الأساس ETEC.
            </p>
          </div>
          <Link
            href="/account/setup-wizard"
            data-testid="account-setup-wizard-card-link"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-[#0D5C46] bg-[#F4FBF7] px-4 py-2 text-xs font-extrabold text-[#063330] transition hover:bg-emerald-50 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200 dark:hover:bg-emerald-900/60"
          >
            بدء معالج التأسيس
          </Link>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-[#B7CEB8]/80 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900/90">
          <div>
            <span className="inline-flex rounded-full border border-[#C8A24B]/50 bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-extrabold text-[#3F2E05] dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200">
              Drive RAG · PDPL · S-03..S-06
            </span>
            <h2 className="mt-2 text-sm font-black text-[#063330] dark:text-slate-100">
              المعرفة الذكية وحوكمة البيانات
            </h2>
            <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
              مخازن المعرفة الأربعة، فحص التنقيح المحلي وطمس الوجوه، خيار AI Opt-Out ووضع الإجازة، والتصدير الكامل والإتلاف التشفيري.
            </p>
          </div>
          <Link
            href="/support/ai-knowledge"
            data-testid="account-ai-knowledge-card-link"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-[#C8A24B] bg-[#FFFBEB] px-4 py-2 text-xs font-extrabold text-[#3F2E05] transition hover:bg-[#FEF3C7] dark:border-amber-600/70 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-900/60"
          >
            فتح المعرفة والحوكمة
          </Link>
        </article>
      </section>
      <section
        data-testid="account-card-companion"
        aria-labelledby="account-companion-bridge-heading"
        className="rounded-2xl border border-[#C8A24B]/50 bg-gradient-to-l from-[#063330] via-[#0A4A38] to-[#0D5C46] p-5 text-white shadow-sm"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#F3DFA2]/40 bg-white/10 text-[#F3DFA2]">
              <Puzzle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <span className="inline-flex rounded-full border border-[#F3DFA2]/40 bg-[#F3DFA2]/15 px-2.5 py-0.5 text-[10px] font-extrabold text-[#F3DFA2]">
                إضافة المتصفح MV3 · نور ومدرستي وحضوري وفارس · بدون كلمات مرور
              </span>
              <h2
                id="account-companion-bridge-heading"
                className="mt-2 text-base font-black text-white dark:text-white"
              >
                جسر سيرس المرافق (SERS Companion Bridge)
              </h2>
              <p className="mt-1 text-xs leading-6 text-emerald-100/90 dark:text-emerald-100/90">
                أصدر رموز ربط آمنة قابلة للإلغاء الفوري (90 يومًا)، راقب سجل التقاط الشواهد والمزامنة، واطّلع على حزمة المحددات الموقّعة ودليل التثبيت لمتصفحات Chrome و Edge و Orion iOS.
              </p>
            </div>
          </div>
          <Link
            href="/account/companion"
            data-testid="account-companion-card-link"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#F3DFA2] px-4 py-2.5 text-xs font-black text-[#063330] transition hover:bg-[#f7e8b9] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F3DFA2]"
          >
            <Puzzle className="h-4 w-4" aria-hidden="true" />
            فتح جسر سيرس المرافق
          </Link>
        </div>
      </section>
      <section
        data-testid="account-card-security"
        aria-labelledby="account-security-passkeys-heading"
        className="rounded-2xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#0D5C46]/25 bg-[#0D5C46] text-[#F3DFA2]">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <span className="inline-flex rounded-full border border-[#C8A24B]/50 bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-extrabold text-[#3F2E05] dark:border-amber-700/50 dark:bg-amber-950/50 dark:text-amber-200">
                WebAuthn · FIDO2 · ES256 · بدون كلمات مرور
              </span>
              <h2
                id="account-security-passkeys-heading"
                className="mt-2 text-base font-black text-slate-950 dark:text-white"
              >
                أمان الحساب ومفاتيح المرور (Passkeys)
              </h2>
              <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                سجّل الدخول ببصمة الوجه أو الإصبع أو مفتاح أمان مشفّر (P-256) مقاوم للتصيد الاحتيالي،
                مع إدارة فورية للمفاتيح النشطة وإلغائها بضغطة واحدة وفق ضوابط NCA ECC.
              </p>
            </div>
          </div>
          <Link
            href="/account/security"
            data-testid="account-security-card-link"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-black text-white transition hover:bg-[#094736] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46]"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            إدارة مفاتيح المرور والأمان
          </Link>
        </div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900/90" aria-label="تفضيلات الصياغة والتعبئة الافتراضية">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-950 dark:text-slate-100">الصياغة العربية والتعبئة الافتراضية للتقارير</h2>
            <p className="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-400">تُحفظ هذه التفضيلات في خزنة جهازك الخاصة وتُستخدم فقط عند الضغط على زر التعبئة الاختياري داخل المحرر.</p>
          </div>
          <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800 dark:bg-teal-950/60 dark:text-teal-200">
            {formatEducatorRoleLabel(activeRoleKey, activeGender)} · {formatBeneficiaryPlural(activeGender)}
          </span>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
            الصيغة اللغوية
            <select
              aria-label="الصيغة اللغوية العربية"
              value={activeGender}
              onChange={e => {
                setProfileSavedNotice(false);
                setPersonalInfo({ gender: e.target.value as EducatorGender });
              }}
              className={field}
            >
              <option value="male">مذكر (معلم / الطلاب)</option>
              <option value="female">مؤنث (معلمة / الطالبات)</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
            الدور التربوي الافتراضي
            <select
              aria-label="الدور التربوي الافتراضي"
              value={activeRoleKey}
              onChange={e => {
                setProfileSavedNotice(false);
                setPersonalInfo({ roleKey: e.target.value as EducatorRoleKey });
              }}
              className={field}
            >
              {EDUCATOR_ROLE_KEYS.map(key => (
                <option key={key} value={key}>{formatEducatorRoleLabel(key, activeGender)}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
            اسم مُعدّ التقرير الافتراضي
            <input
              aria-label="اسم معد التقرير الافتراضي"
              value={profile.fullName || personalInfo.preparer}
              onChange={e => {
                setProfileSavedNotice(false);
                setProfile({ fullName: e.target.value });
                setPersonalInfo({ preparer: e.target.value });
              }}
              placeholder="مثال: أمل عبدالله العتيبي"
              className={field}
            />
          </label>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
            اسم {formatEducatorRoleLabel("principal", activeGender)} (اختياري)
            <input
              aria-label="اسم مدير أو مديرة المدرسة الافتراضي"
              value={personalInfo.principalName ?? ""}
              onChange={e => {
                setProfileSavedNotice(false);
                setPersonalInfo({ principalName: e.target.value });
              }}
              placeholder={`مثال: اسم ${formatEducatorRoleLabel("principal", activeGender)}`}
              className={field}
            />
          </label>
        </div>
        <label className="mt-4 block text-xs font-bold text-slate-700 dark:text-slate-300">
          ترويسة الجهة / المدرسة الافتراضية
          <textarea
            aria-label="ترويسة المدرسة الافتراضية"
            rows={3}
            value={personalInfo.department}
            onChange={e => {
              setProfileSavedNotice(false);
              setPersonalInfo({ department: e.target.value });
            }}
            className={field}
          />
        </label>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">المسمى المعتمد للتعبئة: <strong className="text-slate-800 dark:text-slate-200">{formatEducatorRoleLabel(activeRoleKey, activeGender)}</strong> · الفئة المستفيدة: <strong className="text-slate-800 dark:text-slate-200">{formatBeneficiaryPlural(activeGender)}</strong></p>
          <button
            type="button"
            onClick={() => void handleConfirmSaveLocalPreferences()}
            className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200 dark:hover:bg-teal-900/60"
          >
            تأكيد حفظ التفضيلات محليًا
          </button>
        </div>
        {profileSavedNotice && <p role="status" className="mt-2 text-xs font-semibold text-teal-800 dark:text-teal-300">تم حفظ تفضيلات الصياغة والتعبئة في خزنة جهازك.</p>}
        {profileSaveError && <p role="alert" className="mt-2 text-xs font-semibold text-red-700 dark:text-red-400">{profileSaveError}</p>}
      </section>
      {overview.data?.schools.filter(s => s.status === "invited").map(school => <section key={school.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50 p-5 dark:border-teal-800 dark:bg-teal-950/50"><div><h2 className="font-bold text-slate-950 dark:text-slate-100">دعوة إلى {school.name}</h2><p className="mt-2 text-sm text-slate-700 dark:text-slate-300">الدور المقترح: {roleLabels[school.role]}</p></div><button className={button} disabled={accept.isPending} onClick={() => accept.mutate({ organizationId: school.id })}>قبول الدعوة</button></section>)}
      {accept.error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{accept.error.message}</p>}
      {overview.data?.schools.filter(s => s.status === "active").map(school => <section key={school.id} className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900/90"><div className="flex items-center gap-3"><Building2 className="h-7 w-7 text-teal-700 dark:text-teal-400" /><div><h2 className="font-bold text-slate-950 dark:text-slate-100">{school.name}</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">دورك: {roleLabels[school.role]}</p></div></div>{["owner", "admin"].includes(school.role) && <><SchoolReportIdentityForm school={school} /><SchoolMembers organizationId={school.id} owner={school.role === "owner"} /><SchoolAssignments organizationId={school.id} /></>}</section>)}
      {overview.data && (myAssignments.data?.length ?? 0) > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900/90">
          <h2 className="font-bold text-slate-900 dark:text-slate-100">تكليفاتي المدرسية</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">الأدوار والتكليفات المؤقتة المسندة لحسابك في المدارس النشطة.</p>
          <div className="mt-3 space-y-2">
            {myAssignments.data?.map(item => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/80">
                <div>
                  <p className="font-bold text-slate-900 dark:text-slate-100">{item.rolePackTitleAr} {item.organizationName ? `· ${item.organizationName}` : ""}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {item.decisionNumber ? `قرار ${item.decisionNumber} · ` : ""}
                    {String(item.startsAt).slice(0, 10)} ← {String(item.endsAt).slice(0, 10)}
                  </p>
                </div>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-teal-800 border border-teal-200 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200">
                  {ASSIGNMENT_STATUS_LABELS[item.effectiveStatus ?? item.status] ?? item.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      {overview.data && <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900/90"><h2 className="font-bold text-slate-950 dark:text-slate-100">إنشاء مساحة مدرسة</h2><p className="mt-2 text-xs leading-6 text-slate-500 dark:text-slate-400">ستصبح مالك المساحة، ويمكنك دعوة الحسابات وتوزيع الأدوار بعد إنشائها.</p><form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); createSchool.mutate({ name: schoolName }); }}><label className="flex-1 text-xs font-bold text-slate-700 dark:text-slate-300">اسم المدرسة<input aria-label="اسم المدرسة الجديدة" className={field} required minLength={2} maxLength={255} value={schoolName} onChange={e => setSchoolName(e.target.value)} /></label><button className={button} disabled={createSchool.isPending}>إنشاء المدرسة</button></form>{createSchool.error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{createSchool.error.message}</p>}</section>}
      {overview.data && <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900/90"><h2 className="flex items-center gap-2 font-bold text-slate-950 dark:text-slate-100"><CalendarDays className="h-5 w-5 text-teal-700 dark:text-teal-400" /> السنوات والفصول الدراسية</h2><p className="mt-2 text-xs leading-6 text-slate-500 dark:text-slate-400">أدخل تواريخ الميلادي وفق تقويمك الدراسي. تحفظ تسمية السنة والفصل مع العمل والنسخة التاريخية.</p>
        <div className="mt-4 space-y-2">{years.data?.map(year => <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/80" key={year.id}><p className="text-sm font-bold text-slate-900 dark:text-slate-100">{year.label} <span className="font-normal text-slate-500 dark:text-slate-400">· {year.ownerUserId ? "شخصي" : overview.data?.schools.find(s => s.id === year.organizationId)?.name}</span></p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{year.terms.map(term => term.label).join(" · ")}</p></div>)}</div>
        <form className="mt-5 space-y-4 border-t border-slate-100 pt-5 dark:border-slate-800" onSubmit={e => { e.preventDefault(); createYear.mutate({ ownerType: scope === "personal" ? "personal" : "organization", organizationId: scope === "personal" ? undefined : Number(scope), label: yearLabel, startsOn, endsOn, terms }); }}>
          <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-slate-700 dark:text-slate-300">المساحة<select aria-label="مساحة السنة الدراسية" value={scope} onChange={e => setScope(e.target.value)} className={field}><option value="personal">مساحتي الشخصية</option>{manageable.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label className="text-xs font-bold text-slate-700 dark:text-slate-300">اسم السنة<input aria-label="اسم السنة الدراسية" required minLength={2} maxLength={100} value={yearLabel} onChange={e => setYearLabel(e.target.value)} placeholder="مثال: 1448–1449هـ" className={field} /></label></div>
          <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-slate-700 dark:text-slate-300">بداية السنة<input aria-label="بداية السنة الدراسية" required type="date" value={startsOn} onChange={e => setStartsOn(e.target.value)} className={field} /></label><label className="text-xs font-bold text-slate-700 dark:text-slate-300">نهاية السنة<input aria-label="نهاية السنة الدراسية" required type="date" min={startsOn} value={endsOn} onChange={e => setEndsOn(e.target.value)} className={field} /></label></div>
          {terms.map((term, index) => <fieldset key={index} className="grid gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/80 sm:grid-cols-3"><legend className="text-xs font-bold text-slate-700 dark:text-slate-300">الفصل {index + 1}</legend>{(["label", "startsOn", "endsOn"] as const).map(key => <label key={key} className="text-xs text-slate-700 dark:text-slate-300">{key === "label" ? "اسم الفصل" : key === "startsOn" ? "البداية" : "النهاية"}<input aria-label={`الفصل ${index + 1} ${key}`} required type={key === "label" ? "text" : "date"} value={term[key]} onChange={e => setTerms(values => values.map((value, i) => i === index ? { ...value, [key]: e.target.value } : value))} className={field} /></label>)}</fieldset>)}
          <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex gap-3">{terms.length < 3 && <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 dark:text-teal-400" onClick={() => setTerms(values => [...values, { label: `الفصل ${values.length + 1}`, startsOn: "", endsOn: "" }])}><Plus className="h-4 w-4" />إضافة فصل</button>}{terms.length > 1 && <button type="button" className="text-xs text-red-700 dark:text-red-400" onClick={() => setTerms(values => values.slice(0, -1))}>إزالة آخر فصل</button>}</div><button className={button} disabled={createYear.isPending}>حفظ السنة والفصول</button></div>
          {(createYear.error || years.error) && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{createYear.error?.message || years.error?.message}</p>}
        </form>
      </section>}
    </div></main>
  </div>;
}

import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  Compass,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { HIJRI_SCHOOL_CALENDAR_TRIGGERS } from "@shared/hijri-school-triggers";
import { getVersionedRoleStandardStatus } from "@shared/role-standards-catalog";
import { stripInternalAuditCodes } from "@shared/catalog-status";
import { SELF_EVALUATION_FRAMEWORK_META } from "@shared/self-evaluation";
import type {
  PrincipalControlEntry,
  RoleDiscoveryGroup,
  RoleDiscoveryTeamEntry,
} from "@shared/school-modules-contracts";

const PRINCIPAL_FALLBACK_SECTIONS: ReadonlyArray<PrincipalControlEntry> = [
  {
    key: "self_evaluation",
    title: "التقويم الذاتي",
    route: "/self-evaluation",
    countLabel: "غير محسوبة",
    openCount: 0,
    totalCount: 0,
  },
  {
    key: "improvement_plan",
    title: "خطة التحسين",
    route: "/self-evaluation#improvement",
    countLabel: "غير محسوبة",
    openCount: 0,
    totalCount: 0,
  },
  {
    key: "operational_plan",
    title: "الخطة التشغيلية",
    route: "/modules/leadership?tab=operate",
    countLabel: "غير محسوبة",
    openCount: 0,
    totalCount: 0,
  },
  {
    key: "assignments",
    title: "التكليفات",
    route: "/account",
    countLabel: "غير محسوبة",
    openCount: 0,
    totalCount: 0,
  },
  {
    key: "committees_minutes",
    title: "اللجان والمحاضر",
    route: "/modules/leadership?tab=minutes",
    countLabel: "غير محسوبة",
    openCount: 0,
    totalCount: 0,
  },
  {
    key: "execution_followup",
    title: "متابعة التنفيذ",
    route: "/reviews",
    countLabel: "غير محسوبة",
    openCount: 0,
    totalCount: 0,
  },
];

const WORK_TYPE_LABELS: Record<string, string> = {
  report: "تقرير",
  portfolio: "ملف إنجاز / دورة",
  module_record: "سجل تشغيلي",
  action_item: "إجراء متابعة",
};

interface RoleDiscoveryHubPanelProps {
  compactOnHome?: boolean;
}

export default function RoleDiscoveryHubPanel({
  compactOnHome = false,
}: RoleDiscoveryHubPanelProps) {
  const { isAuthenticated } = useAuth();
  const [, navigate] = useLocation();
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>("all");

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });

  const orgs = useMemo(
    () => (Array.isArray(orgsQuery.data) ? orgsQuery.data : []),
    [orgsQuery.data],
  );
  const activeOrg = useMemo(
    () => orgs.find(o => o.id === selectedOrgId) ?? orgs[0],
    [orgs, selectedOrgId],
  );
  const activeOrgId = activeOrg?.id;
  const isOwnerOrAdmin = activeOrg
    ? activeOrg.role === "owner" || activeOrg.role === "admin"
    : false;

  const discoveryQuery = trpc.domain.roleDiscovery.list.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { enabled: isAuthenticated, retry: false },
  );
  const principalHubQuery = trpc.domain.roleDiscovery.principalHub.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { enabled: isAuthenticated, retry: false },
  );
  const teamsQuery = trpc.domain.roleDiscovery.teams.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { enabled: isAuthenticated, retry: false },
  );
  const pdplAggregateQuery = trpc.domain.schoolModules.pdpl.principalAggregate.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: isAuthenticated && Boolean(activeOrgId) && isOwnerOrAdmin,
      retry: false,
    },
  );

  const discoveryError =
    orgsQuery.error ??
    discoveryQuery.error ??
    principalHubQuery.error ??
    teamsQuery.error ??
    pdplAggregateQuery.error;

  const retryFailedDiscoveryQueries = () => {
    if (orgsQuery.error) void orgsQuery.refetch();
    if (discoveryQuery.error) void discoveryQuery.refetch();
    if (principalHubQuery.error) void principalHubQuery.refetch();
    if (teamsQuery.error) void teamsQuery.refetch();
    if (pdplAggregateQuery.error) void pdplAggregateQuery.refetch();
  };

  const groups: RoleDiscoveryGroup[] = useMemo(
    () => (Array.isArray(discoveryQuery.data?.groups) ? discoveryQuery.data.groups : []),
    [discoveryQuery.data],
  );
  const principalSections: PrincipalControlEntry[] = useMemo(() => {
    if (!principalHubQuery.data?.organizationId) return [];
    const raw = principalHubQuery.data.sections;
    if (Array.isArray(raw) && raw.length === 6) return raw;
    if (isOwnerOrAdmin) return [...PRINCIPAL_FALLBACK_SECTIONS];
    return [];
  }, [principalHubQuery.data, isOwnerOrAdmin]);

  const teams: RoleDiscoveryTeamEntry[] = useMemo(
    () => (Array.isArray(teamsQuery.data?.teams) ? teamsQuery.data.teams : []),
    [teamsQuery.data],
  );

  const visibleGroups = useMemo(() => {
    if (selectedGroupKey === "all") return groups;
    const filtered = groups.filter(
      g => `${g.rolePackId}:${g.assignmentId ?? "base"}` === selectedGroupKey,
    );
    return filtered.length > 0 ? filtered : groups;
  }, [groups, selectedGroupKey]);

  const calendarTriggers = useMemo(() => {
    const fromDiscovery = groups
      .flatMap(g => g.items)
      .filter(i => i.sourceKind === "calendar_trigger");
    if (fromDiscovery.length > 0) {
      return fromDiscovery.slice(0, compactOnHome ? 3 : 6);
    }
    return HIJRI_SCHOOL_CALENDAR_TRIGGERS.slice(0, compactOnHome ? 3 : 6).map(t => ({
      id: `static-cal:${t.id}`,
      title: t.label,
      titleAr: `${t.seasonBadge}: ${t.label}`,
      route: `/work?prefillTitle=${encodeURIComponent(t.suggestedTitle)}`,
      denominatorBadge: "0/1",
    }));
  }, [compactOnHome, groups]);

  if (!isAuthenticated) return null;

  return (
    <section
      aria-label="لوحة اكتشاف الأعمال حسب الدور والتكليف"
      className="mt-6 space-y-5 rounded-3xl border border-teal-200/80 bg-white p-5 shadow-sm sm:p-6"
    >
      {/* Header + School Switcher + O009 Banner */}
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800 border border-teal-200">
              <Compass className="h-3.5 w-3.5" />
              ما أحتاج إنجازه اليوم
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-900 border border-teal-200">
              <ShieldCheck className="h-3 w-3" />
              المرجعية الموزونة وفق الدليل الإرشادي (الإصدار الثاني)، والأدوار المساندة استرشادية
            </span>
          </div>
          <h2
            className="mt-2 text-lg font-black text-slate-950 sm:text-xl"
            style={{ fontFamily: "'Tajawal', sans-serif" }}
          >
            اكتشاف الأعمال حسب الدور والتكليف والفرق المدرسية
          </h2>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            الدور أو التكليف ← العمل المطلوب ← الشواهد والبيانات المحفوظة ← الخطوة التالية المعلّلة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {orgs.length > 1 && (
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <span>المدرسة:</span>
              <select
                aria-label="اختيار المدرسة"
                value={activeOrgId ?? ""}
                onChange={e => {
                  setSelectedOrgId(Number(e.target.value) || undefined);
                  setSelectedGroupKey("all");
                }}
                className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
              >
                {orgs.map(o => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {compactOnHome && (
            <button
              type="button"
              onClick={() => navigate("/discovery")}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
            >
              عرض لوحة الأدوار الكاملة
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {discoveryError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-800"
        >
          <p className="font-bold">تعذر تحميل بيانات لوحة الأدوار: {discoveryError.message}</p>
          <button
            type="button"
            onClick={retryFailedDiscoveryQueries}
            className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-900 hover:bg-red-100"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Empty-school fallback for independent personal users (U-NEW) */}
      {!orgsQuery.isLoading && !orgsQuery.error && orgs.length === 0 && (
        <div className="rounded-2xl border border-dashed border-teal-300 bg-teal-50/40 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold text-slate-900">
                حساب شخصي مستقل — يمكنك العمل مباشرة في أعمالي أو ربط مدرسة من الحساب
              </p>
              <p className="mt-1 text-xs text-slate-600">
                تظهر أعمال المدرسة والتكليفات والفرق عند قبول دعوة مدرسة أو إنشاء مساحة مدرسة جديدة.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate("/work")}
                className="min-h-11 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800"
              >
                العمل في أعمالي
              </button>
              <button
                type="button"
                onClick={() => navigate("/account")}
                className="min-h-11 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                الحساب والمدرسة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Principal 6 Literal Sections + PDPL Aggregate Summary */}
      {Boolean(principalHubQuery.data?.organizationId) && principalSections.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-teal-700" />
              <h3 className="text-sm font-bold text-slate-900">مداخل قيادة المدرسة الستة</h3>
            </div>
            <span className="text-[11px] text-slate-600">
              {stripInternalAuditCodes(SELF_EVALUATION_FRAMEWORK_META.titleAr)}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {principalSections.map(sec => (
              <button
                key={sec.key}
                type="button"
                onClick={() => navigate(sec.route)}
                className="flex min-h-11 items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-right transition hover:border-teal-400 hover:bg-teal-50/40"
              >
                <span className="text-xs font-bold text-slate-900">{sec.title}</span>
                <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
                  {sec.countLabel}
                </span>
              </button>
            ))}
          </div>
          {isOwnerOrAdmin && pdplAggregateQuery.data && (
            <div className="rounded-xl border border-emerald-200 bg-white p-3 text-xs text-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  ملخص القيادة التجميعي (بيانات مجمّعة — محمية بضوابط PDPL)
                </span>
                <span className="text-[11px] text-slate-500">
                  دون كشف أسماء أو تفاصيل الحالات الفردية
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-3 text-[11px] font-semibold text-slate-700">
                <span>إجمالي الطلاب: {pdplAggregateQuery.data.totalSchoolStudents}</span>
                <span>الوقائع المسجلة: {pdplAggregateQuery.data.incidentsCount}</span>
                <span>حالات فريدة: {pdplAggregateQuery.data.uniqueStudentsCount}</span>
                <span>ملاحظات الطفولة: {pdplAggregateQuery.data.kgObservationsCount}</span>
                <span>خطط التربية الخاصة: {pdplAggregateQuery.data.spedCasesCount}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Role & Temporary Assignment Discovery Groups */}
      {groups.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="تصفية حسب الدور أو التكليف">
            <button
              type="button"
              role="tab"
              aria-selected={selectedGroupKey === "all"}
              onClick={() => setSelectedGroupKey("all")}
              className={`min-h-11 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                selectedGroupKey === "all"
                  ? "bg-teal-700 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              كل الأدوار والتكليفات ({groups.length})
            </button>
            {groups.map(group => {
              const key = `${group.rolePackId}:${group.assignmentId ?? "base"}`;
              const active = selectedGroupKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedGroupKey(key)}
                  className={`min-h-11 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {group.titleAr}
                  {group.assignmentId ? " (تكليف)" : ""}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {visibleGroups.map(group => {
              const key = `${group.rolePackId}:${group.assignmentId ?? "base"}`;
              const versionedStatus = getVersionedRoleStandardStatus(group.rolePackId);
              const isOfficial =
                group.standardsStatus?.referenceStatus === "official" ||
                versionedStatus.officialScoringEnabled;
              const statusNote = stripInternalAuditCodes(
                isOfficial
                  ? versionedStatus.sourceNoteAr
                  : group.standardsStatus?.sourceNoteAr ?? versionedStatus.sourceNoteAr,
              );
              const itemsToShow = compactOnHome ? group.items.slice(0, 4) : group.items;
              return (
                <div
                  key={key}
                  className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-950">{group.titleAr}</h3>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {isOfficial ? `مرجع رسمي: ${statusNote}` : statusNote}
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        isOfficial
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : "border-amber-200 bg-amber-50 text-amber-800"
                      }`}
                    >
                      {isOfficial ? "مرجع رسمي (الإصدار الثاني)" : "تنظيم استرشادي"}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {itemsToShow.map(item => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-slate-900">
                            {item.titleAr}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold">
                              {item.moduleCode}
                            </span>
                            <span>{WORK_TYPE_LABELS[item.workType] ?? item.workType}</span>
                            {item.assignment && (
                              <span className="text-teal-800">
                                ينتهي {item.assignment.endsAt.slice(0, 10)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
                            {item.denominatorBadge}
                          </span>
                          <button
                            type="button"
                            onClick={() => navigate(item.route)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800"
                          >
                            {item.sourceKind === "calendar_trigger" ? "الخطوة التالية" : "متابعة العمل"}
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 5 Cross-Role Team Views (T-01..T-05) */}
      {teams.length > 0 && (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700" />
            <h3 className="text-sm font-bold text-slate-900">الفرق واللجان المدرسية المشتركة</h3>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {teams.map(team => (
              <div
                key={`${team.organizationId}:${team.teamId}`}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/40 p-3.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-900">
                      {team.code}
                    </span>
                    <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700">
                      {team.denominatorBadge}
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-bold text-slate-950">{team.titleAr}</p>
                  <p className="mt-1 text-[11px] leading-4 text-slate-600">{team.descriptionAr}</p>
                  <p className="mt-1.5 text-[10px] text-slate-500">{team.ownerBoundaryAr}</p>
                  {team.pdplAggregateNote && (
                    <p className="mt-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-900">
                      {team.pdplAggregateNote}
                    </p>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-2.5">
                  <span className="text-[10px] text-slate-500">
                    {team.isLead ? "صلاحية قيادة/اعتماد" : "عضوية فريق"} · {team.moduleCodes.slice(0, 3).join(" · ")}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(team.route)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-bold text-teal-900 hover:bg-teal-50"
                  >
                    فتح المسار
                    <ArrowLeft className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Hijri Calendar Triggers Strip */}
      <div className="space-y-2.5 border-t border-slate-100 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-teal-700" />
            <h3 className="text-sm font-bold text-slate-900">مناسبات ومواسم التقويم المدرسي</h3>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <Sparkles className="h-3 w-3 text-teal-600" />
            توثيق مباشر في أعمالي
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {calendarTriggers.map(trigger => (
            <button
              key={trigger.id}
              type="button"
              onClick={() => navigate(trigger.route)}
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-right transition hover:border-teal-300 hover:bg-teal-50/40"
            >
              <span className="truncate text-xs font-bold text-slate-800">{trigger.titleAr}</span>
              <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-teal-800 border border-teal-200">
                {trigger.denominatorBadge}
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

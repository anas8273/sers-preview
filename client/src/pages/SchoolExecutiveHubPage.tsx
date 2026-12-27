import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cloud,
  CloudOff,
  FileSignature,
  FileText,
  Info,
  LayoutDashboard,
  Loader2,
  Lock,
  Megaphone,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { toast } from "sonner";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { useAuth } from "@/_core/hooks/useAuth";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";
import {
  SAUDI_MOE_COMMITTEES,
  type InternalCircular,
  type SchoolCommitteeRecord,
  type StaffPermissionRecord,
} from "@shared/school-committees";
import {
  buildCircularA4Html,
  buildCommitteeDecreeA4Html,
  buildPermissionSlipA4Html,
  openA4PrintWindow,
  type SchoolHeaderMeta,
} from "@/lib/school-hub-print";

type HubTab = "dashboard" | "circulars" | "committees" | "permissions";

const STORAGE_KEY = "sers:school-executive-hub:v1";

function scopedStorageKey(userId: number | undefined, orgId: number | null | undefined): string {
  if (!userId) return STORAGE_KEY;
  return orgId ? `sers:school-executive-hub:v2:u:${userId}:org:${orgId}` : `sers:school-executive-hub:v2:u:${userId}:personal`;
}

const ROLE_LABEL_AR: Record<string, string> = {
  owner: "مالك المدرسة",
  admin: "مدير / وكيل",
  reviewer: "مراجع (عرض فقط)",
  member: "عضو (عرض فقط)",
  personal: "مساحة شخصية",
};

interface PersistedHubState {
  header: SchoolHeaderMeta;
  circulars: InternalCircular[];
  committees: SchoolCommitteeRecord[];
  permissions: StaffPermissionRecord[];
}

function createEmptyHeader(schoolName = ""): SchoolHeaderMeta {
  return {
    educationDepartment: "",
    schoolName,
    principalName: "",
    academicTerm: "",
    hijriDate: "",
  };
}

/**
 * Clean, zero-seeded committees state (`A30`): preserves official committee definitions
 * with 0 meetings, empty chair/members, and inactive until configured by the school.
 */
function createCleanCommitteesState(): SchoolCommitteeRecord[] {
  return SAUDI_MOE_COMMITTEES.map(template => ({
    ...template,
    chairName: "",
    members: [],
    meetingsCount: 0,
    lastMeetingDate: "",
    active: false,
  }));
}

function createEmptyHubState(schoolName = ""): PersistedHubState {
  return {
    header: createEmptyHeader(schoolName),
    circulars: [],
    committees: createCleanCommitteesState(),
    permissions: [],
  };
}

const EMPTY_HUB_STATE_JSON = JSON.stringify(createEmptyHubState());

function parseStoredHubState(raw: string | null, fallbackSchoolName = ""): PersistedHubState {
  const fallback = createEmptyHubState(fallbackSchoolName);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedHubState>;
    return {
      header: { ...fallback.header, ...(parsed.header ?? {}) },
      circulars: Array.isArray(parsed.circulars) ? parsed.circulars : [],
      committees:
        Array.isArray(parsed.committees) && parsed.committees.length > 0
          ? parsed.committees
          : fallback.committees,
      permissions: Array.isArray(parsed.permissions) ? parsed.permissions : [],
    };
  } catch {
    return fallback;
  }
}

function loadGuestHubState(): PersistedHubState {
  if (typeof window === "undefined") return createEmptyHubState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return parseStoredHubState(raw);
  } catch {
    return createEmptyHubState();
  }
}

export interface SchoolHubMetricRow {
  key: string;
  label: string;
  rawCount: number;
  denominator: number | null;
  percent: number | null;
  percentDisplay: string;
  denominatorSource: string;
  periodLabel: string;
}

/**
 * Computes transparent school operational metrics strictly from real counts and verified denominators (`A30`).
 * Never applies artificial multipliers or hardcoded synthetic denominators.
 * When a denominator is unavailable or zero, reports `"غير محدد"`.
 */
export function computeVerifiedSchoolHubMetrics(input: {
  cloudWorksCount: number;
  approvedReviewsCount: number;
  pendingReviewsCount: number;
  totalReviewsCount: number;
  circularsCount: number;
  ackReceiptsCount: number;
  totalReceiptsCount: number;
  activeCommitteesCount: number;
  totalCommitteesCount: number;
  totalCommitteeMeetings: number;
  plannedCommitteeMeetingsForActive: number;
  permissionsCount: number;
  periodLabel?: string;
}): SchoolHubMetricRow[] {
  const period = input.periodLabel?.trim() || "غير محدد";
  const pct = (num: number, den: number | null): { percent: number | null; display: string } => {
    if (den === null || den <= 0) return { percent: null, display: "غير محدد" };
    const value = Math.round((num / den) * 100);
    return { percent: value, display: `${value}%` };
  };

  const reviewsPct = pct(input.approvedReviewsCount, input.totalReviewsCount > 0 ? input.totalReviewsCount : null);
  const receiptsPct = pct(input.ackReceiptsCount, input.totalReceiptsCount > 0 ? input.totalReceiptsCount : null);
  const committeesDen = input.totalCommitteesCount > 0 ? input.totalCommitteesCount : null;
  const committeesPct = pct(input.activeCommitteesCount, committeesDen);
  const meetingsDen =
    input.activeCommitteesCount > 0 && input.plannedCommitteeMeetingsForActive > 0
      ? input.plannedCommitteeMeetingsForActive
      : null;
  const meetingsPct = pct(input.totalCommitteeMeetings, meetingsDen);

  return [
    {
      key: "cloud_works",
      label: "الأعمال السحابية",
      rawCount: input.cloudWorksCount,
      denominator: null,
      percent: null,
      percentDisplay: "غير محدد",
      denominatorSource: "عدد خام — غير محدد (لا يوجد هدف عددي معتمد للأعمال في هذه الفترة)",
      periodLabel: period,
    },
    {
      key: "reviews",
      label: "الاعتمادات المنجزة",
      rawCount: input.approvedReviewsCount,
      denominator: input.totalReviewsCount > 0 ? input.totalReviewsCount : null,
      percent: reviewsPct.percent,
      percentDisplay: reviewsPct.display,
      denominatorSource:
        input.totalReviewsCount > 0
          ? `إجمالي طلبات المراجعة المسجلة (${input.totalReviewsCount}، منها ${input.pendingReviewsCount} معلّقة)`
          : "غير محدد (لا توجد طلبات مراجعة مسجلة)",
      periodLabel: period,
    },
    {
      key: "circular_receipts",
      label: "توقيع العلم بالتعاميم",
      rawCount: input.ackReceiptsCount,
      denominator: input.totalReceiptsCount > 0 ? input.totalReceiptsCount : null,
      percent: receiptsPct.percent,
      percentDisplay: receiptsPct.display,
      denominatorSource:
        input.totalReceiptsCount > 0
          ? `إجمالي المستلمين المسجلين في ${input.circularsCount} تعميم`
          : "غير محدد (لا يوجد مستلمون مسجلون)",
      periodLabel: period,
    },
    {
      key: "active_committees",
      label: "اللجان المفعّلة",
      rawCount: input.activeCommitteesCount,
      denominator: committeesDen,
      percent: committeesPct.percent,
      percentDisplay: committeesPct.display,
      denominatorSource:
        committeesDen !== null
          ? `من أصل ${committeesDen} لجنة مسجلة في سجل المدرسة`
          : "غير محدد",
      periodLabel: period,
    },
    {
      key: "committee_meetings",
      label: "اجتماعات اللجان الموثّقة",
      rawCount: input.totalCommitteeMeetings,
      denominator: meetingsDen,
      percent: meetingsPct.percent,
      percentDisplay: meetingsPct.display,
      denominatorSource:
        meetingsDen !== null
          ? `مجموع الاجتماعات المستهدفة للجان المفعّلة فقط (${meetingsDen} اجتماعًا)`
          : "غير محدد (لم تُفعّل لجان أو لم يُحدد مستهدف اجتماعات)",
      periodLabel: period,
    },
    {
      key: "permissions",
      label: "سجلات الاستئذان",
      rawCount: input.permissionsCount,
      denominator: null,
      percent: null,
      percentDisplay: "غير محدد",
      denominatorSource: "عدد خام للسجلات الموثقة في الفترة",
      periodLabel: period,
    },
  ];
}

export default function SchoolExecutiveHubPage() {
  const [location, navigate] = useLocation();
  const { user, isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState<HubTab>("dashboard");
  const [state, setState] = useState<PersistedHubState>(() =>
    isAuthenticated ? createEmptyHubState() : loadGuestHubState(),
  );

  // Live cloud queries (enabled when authenticated)
  const worksQuery = trpc.domain.work.list.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const reviewsQuery = trpc.domain.review.list.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { enabled: isAuthenticated, retry: false });

  const orgs = orgsQuery.data ?? [];
  const hasMultipleOrgs = orgs.length > 1;
  const [explicitOrgId, setExplicitOrgId] = useState<number | null>(null);

  // A14: NEVER silently pick orgs[0] when user belongs to multiple schools.
  useEffect(() => {
    if (!isAuthenticated || orgsQuery.isLoading) return;
    if (orgs.length === 1) {
      setExplicitOrgId(orgs[0]!.id);
    } else if (orgs.length === 0) {
      setExplicitOrgId(null);
    } else if (explicitOrgId !== null && !orgs.some(o => o.id === explicitOrgId)) {
      setExplicitOrgId(null);
    }
  }, [isAuthenticated, orgsQuery.isLoading, orgs, explicitOrgId]);

  const activeOrg = useMemo(
    () => (explicitOrgId !== null ? orgs.find(o => o.id === explicitOrgId) ?? null : null),
    [orgs, explicitOrgId],
  );
  const needsSchoolSelection = isAuthenticated && !orgsQuery.isLoading && hasMultipleOrgs && explicitOrgId === null;
  const activeOrgId = activeOrg?.id;
  const hubCloudEnabled = isAuthenticated && !orgsQuery.isLoading && !needsSchoolSelection;

  const hubStateQuery = trpc.domain.schoolHub.getState.useQuery(
    activeOrgId !== undefined ? { organizationId: activeOrgId } : undefined,
    {
      enabled: hubCloudEnabled,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );
  const saveHubMutation = trpc.domain.schoolHub.saveState.useMutation();
  const saveMutateAsyncRef = useRef(saveHubMutation.mutateAsync);
  saveMutateAsyncRef.current = saveHubMutation.mutateAsync;
  const isSavingRef = useRef(false);
  const pendingSyncRef = useRef(false);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const [hydratedScopeKey, setHydratedScopeKey] = useState<string | null>(null);
  const hydratedScopeRef = useRef<string | null>(null);
  const activeOrgIdRef = useRef<number | undefined>(activeOrgId);
  activeOrgIdRef.current = activeOrgId;
  const lastSyncedJsonRef = useRef<string | null>(null);
  const cloudVersionRef = useRef<number>(0);
  const [cloudMeta, setCloudMeta] = useState<{
    scopeLabel: string;
    version: number;
    savedAt: string | null;
    role: string;
    canWrite: boolean;
  } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [copiedLocalOnConflict, setCopiedLocalOnConflict] = useState(false);

  const canWrite = useMemo(() => {
    if (!isAuthenticated) return true;
    if (needsSchoolSelection) return false;
    if (cloudMeta) return cloudMeta.canWrite;
    if (activeOrg) return activeOrg.role === "owner" || activeOrg.role === "admin";
    return true;
  }, [isAuthenticated, needsSchoolSelection, cloudMeta, activeOrg]);

  const activeCacheKey = useMemo(
    () => scopedStorageKey(isAuthenticated ? user?.id : undefined, activeOrgId ?? null),
    [isAuthenticated, user?.id, activeOrgId],
  );

  // Reset local editor view immediately whenever user/school scope switches so data never bleeds across schools or accounts (A14).
  useEffect(() => {
    if (!isAuthenticated) {
      hydratedScopeRef.current = null;
      setHydratedScopeKey(null);
      lastSyncedJsonRef.current = null;
      cloudVersionRef.current = 0;
      setCloudMeta(null);
      setSyncError(null);
      setConflictMessage(null);
      setState(loadGuestHubState());
      return;
    }
    hydratedScopeRef.current = null;
    setHydratedScopeKey(null);
    lastSyncedJsonRef.current = null;
    cloudVersionRef.current = 0;
    setCloudMeta(null);
    setSyncError(null);
    setConflictMessage(null);
    setState(createEmptyHubState(activeOrg?.name ?? ""));
  }, [isAuthenticated, user?.id, activeOrgId, activeOrg?.name]);

  // Hydrate from cloud when authenticated and cloud data arrives for the current explicit scope
  useEffect(() => {
    if (!isAuthenticated || needsSchoolSelection) return;
    const cloud = hubStateQuery.data;
    if (!cloud) return;
    if (activeOrgId !== undefined && cloud.organizationId !== activeOrgId) return;
    if (hydratedScopeRef.current === cloud.scopeKey) return;

    hydratedScopeRef.current = cloud.scopeKey;
    cloudVersionRef.current = cloud.version;
    setCloudMeta({
      scopeLabel: cloud.scopeLabel,
      version: cloud.version,
      savedAt: cloud.updatedAt,
      role: cloud.role ?? (activeOrg?.role ?? "personal"),
      canWrite: cloud.canWrite ?? true,
    });
    setSyncError(null);
    setConflictMessage(null);

    if (cloud.state) {
      const hydrated: PersistedHubState = {
        header: {
          ...createEmptyHeader(activeOrg?.name ?? ""),
          ...(cloud.state.header ?? {}),
        },
        circulars: cloud.state.circulars,
        committees:
          cloud.state.committees.length > 0 ? cloud.state.committees : createCleanCommitteesState(),
        permissions: cloud.state.permissions,
      };
      lastSyncedJsonRef.current = JSON.stringify(hydrated);
      setState(hydrated);
    } else {
      // Fresh cloud scope — start clean with real school name only, no fake sample records (A30).
      const cleanState = createEmptyHubState(activeOrg?.name ?? "");
      lastSyncedJsonRef.current = JSON.stringify(cleanState);
      setState(cleanState);
    }
    setHydratedScopeKey(cloud.scopeKey);
  }, [isAuthenticated, needsSchoolSelection, hubStateQuery.data, activeOrgId, activeOrg?.name, activeOrg?.role]);

  const isCloudLoading = isAuthenticated && !needsSchoolSelection && (orgsQuery.isLoading || hubStateQuery.isLoading);

  const syncToCloud = useCallback(
    async (targetState: PersistedHubState, manual = false) => {
      if (!isAuthenticated || isCloudLoading || needsSchoolSelection || !canWrite) return;
      if (conflictMessage) {
        if (manual) {
          toast.error("يوجد تعارض إصدار على الخادم — أعد تحميل أحدث نسخة أولاً قبل الحفظ");
        }
        return;
      }
      if (isSavingRef.current) {
        pendingSyncRef.current = true;
        return;
      }
      isSavingRef.current = true;
      const requestOrgId = activeOrgId;
      const requestScopeKey = hydratedScopeRef.current;
      try {
        const res = await saveMutateAsyncRef.current({
          organizationId: requestOrgId,
          expectedVersion: cloudVersionRef.current,
          state: targetState,
        });
        // X003/X005: If user switched schools while save was in flight, discard stale version/meta update!
        if (
          activeOrgIdRef.current !== requestOrgId ||
          hydratedScopeRef.current !== requestScopeKey
        ) {
          pendingSyncRef.current = false;
          return;
        }
        cloudVersionRef.current = res.version;
        lastSyncedJsonRef.current = JSON.stringify(targetState);
        setCloudMeta(prev => ({
          scopeLabel: res.scopeLabel,
          version: res.version,
          savedAt: res.savedAt,
          role: res.role ?? prev?.role ?? "personal",
          canWrite: res.canWrite ?? prev?.canWrite ?? true,
        }));
        setSyncError(null);
        setConflictMessage(null);
        if (manual) {
          toast.success(`تم الحفظ السحابي بنجاح (${res.scopeLabel} — إصدار #${res.version})`);
        }
      } catch (err) {
        if (
          activeOrgIdRef.current !== requestOrgId ||
          hydratedScopeRef.current !== requestScopeKey
        ) {
          pendingSyncRef.current = false;
          return;
        }
        if (isTrpcConflictError(err)) {
          const msg = extractConflictMessage(
            err,
            "تغيّرت بيانات مركز المدرسة من مستخدم آخر (نسخة أحدث على الخادم). أعد تحميل أحدث نسخة قبل الحفظ.",
          );
          setConflictMessage(msg);
          setSyncError("تعارض إصدار سحابي (409) — تم إيقاف الكتابة فوق التحديث الأحدث");
          pendingSyncRef.current = false;
          if (manual) {
            toast.error(msg);
          }
        } else {
          setSyncError("تعذر الحفظ السحابي — تم الاحتفاظ بنسخة محلية معزولة لنطاقك");
          if (manual) {
            toast.error(err instanceof Error ? err.message : "تعذر الحفظ السحابي حالياً");
          }
        }
      } finally {
        isSavingRef.current = false;
        if (pendingSyncRef.current && !conflictMessage) {
          pendingSyncRef.current = false;
          const nextState = latestStateRef.current;
          if (JSON.stringify(nextState) !== lastSyncedJsonRef.current) {
            void syncToCloud(nextState, false);
          }
        }
      }
    },
    [activeOrgId, isAuthenticated, isCloudLoading, needsSchoolSelection, canWrite, conflictMessage],
  );

  const handleReloadAfterConflict = useCallback(async () => {
    setConflictMessage(null);
    setCopiedLocalOnConflict(false);
    hydratedScopeRef.current = null;
    setHydratedScopeKey(null);
    await hubStateQuery.refetch();
  }, [hubStateQuery]);

  const handleCopyLocalOnConflict = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(latestStateRef.current, null, 2));
      setCopiedLocalOnConflict(true);
    } catch {
      toast.error("تعذر النسخ التلقائي إلى الحافظة");
    }
  }, []);

  // Debounced auto-sync to MySQL cloud (800ms after edits when authenticated & writable)
  useEffect(() => {
    if (!isAuthenticated || !hubCloudEnabled || !hydratedScopeKey || !canWrite || conflictMessage) return;
    const serialized = JSON.stringify(state);
    if (serialized === lastSyncedJsonRef.current) return;

    const timer = window.setTimeout(() => {
      void syncToCloud(state, false);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [state, isAuthenticated, hubCloudEnabled, hydratedScopeKey, canWrite, conflictMessage, syncToCloud]);

  // Persist locally isolated by account + school scope (and guest STORAGE_KEY only when unauthenticated)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const serialized = JSON.stringify(state);
    if (!isAuthenticated) {
      if (serialized === EMPTY_HUB_STATE_JSON && !window.localStorage.getItem(STORAGE_KEY)) {
        return;
      }
      try {
        window.localStorage.setItem(STORAGE_KEY, serialized);
      } catch {
        // Ignore storage quota errors
      }
      return;
    }
    if (!hydratedScopeKey) return;
    try {
      window.localStorage.setItem(activeCacheKey, serialized);
    } catch {
      // Ignore storage quota errors
    }
  }, [state, isAuthenticated, hydratedScopeKey, activeCacheKey]);

  // Tab 2: Circulars form state
  const [circNumber, setCircNumber] = useState("");
  const [circDate, setCircDate] = useState("");
  const [circTitle, setCircTitle] = useState("");
  const [circTarget, setCircTarget] = useState("");
  const [circBody, setCircBody] = useState("");
  const [selectedCircularId, setSelectedCircularId] = useState<string>("");
  const [newReceiptName, setNewReceiptName] = useState("");
  const [newReceiptRole, setNewReceiptRole] = useState("معلم");

  // Tab 3: Committees filter & inline edit
  const [committeeSearch, setCommitteeSearch] = useState("");
  const [editingCommitteeId, setEditingCommitteeId] = useState<string | null>(null);
  const [newMemberInput, setNewMemberInput] = useState("");

  // Tab 4: Permissions form & search
  const [permStaffName, setPermStaffName] = useState("");
  const [permSpecialty, setPermSpecialty] = useState("");
  const [permDate, setPermDate] = useState("");
  const [permExitTime, setPermExitTime] = useState("");
  const [permReturnTime, setPermReturnTime] = useState("");
  const [permReason, setPermReason] = useState("");
  const [permSubstitute, setPermSubstitute] = useState("");
  const [permWaitingPeriod, setPermWaitingPeriod] = useState("");
  const [permSearch, setPermSearch] = useState("");

  // Scope cloud works and reviews strictly to the active school (or personal scope) so schools never mix (A14/A30).
  const scopedWorks = useMemo(() => {
    const all = worksQuery.data ?? [];
    if (activeOrgId !== undefined) {
      return all.filter(w => w.ownerType === "organization" && w.ownerOrganizationId === activeOrgId);
    }
    if (needsSchoolSelection) return [];
    return all.filter(w => w.ownerType === "personal");
  }, [worksQuery.data, activeOrgId, needsSchoolSelection]);

  const scopedReviews = useMemo(() => {
    const all = reviewsQuery.data ?? [];
    if (activeOrgId !== undefined) {
      return all.filter(r => r.ownerOrganizationId === activeOrgId);
    }
    if (needsSchoolSelection) return [];
    return all.filter(r => r.ownerOrganizationId == null);
  }, [reviewsQuery.data, activeOrgId, needsSchoolSelection]);

  const cloudWorksCount = scopedWorks.length;
  const approvedReviewsCount = scopedReviews.filter(r => r.status === "approved").length;
  const pendingReviewsCount = scopedReviews.filter(r => r.status === "pending").length;
  const totalReviewsCount = scopedReviews.length;

  const totalReceipts = useMemo(
    () => state.circulars.reduce((acc, c) => acc + c.receipts.length, 0),
    [state.circulars],
  );
  const ackReceipts = useMemo(
    () => state.circulars.reduce((acc, c) => acc + c.receipts.filter(r => r.acknowledged).length, 0),
    [state.circulars],
  );
  const circularReadRateLabel =
    totalReceipts > 0 ? `${Math.round((ackReceipts / totalReceipts) * 100)}%` : "غير محدد";

  const activeCommitteesCount = useMemo(
    () => state.committees.filter(c => c.active).length,
    [state.committees],
  );
  const totalCommitteeMeetings = useMemo(
    () => state.committees.reduce((acc, c) => acc + c.meetingsCount, 0),
    [state.committees],
  );
  const plannedCommitteeMeetingsForActive = useMemo(
    () =>
      state.committees
        .filter(c => c.active)
        .reduce((acc, c) => acc + Math.max(0, c.recommendedMeetingsPerTerm), 0),
    [state.committees],
  );

  const verifiedMetrics = useMemo(
    () =>
      computeVerifiedSchoolHubMetrics({
        cloudWorksCount,
        approvedReviewsCount,
        pendingReviewsCount,
        totalReviewsCount,
        circularsCount: state.circulars.length,
        ackReceiptsCount: ackReceipts,
        totalReceiptsCount: totalReceipts,
        activeCommitteesCount,
        totalCommitteesCount: state.committees.length,
        totalCommitteeMeetings,
        plannedCommitteeMeetingsForActive,
        permissionsCount: state.permissions.length,
        periodLabel: state.header.academicTerm,
      }),
    [
      cloudWorksCount,
      approvedReviewsCount,
      pendingReviewsCount,
      totalReviewsCount,
      state.circulars.length,
      ackReceipts,
      totalReceipts,
      activeCommitteesCount,
      state.committees.length,
      totalCommitteeMeetings,
      plannedCommitteeMeetingsForActive,
      state.permissions.length,
      state.header.academicTerm,
    ],
  );

  const rawCountsChartData = useMemo(
    () =>
      verifiedMetrics.map(m => ({
        pillar: m.label,
        count: m.rawCount,
      })),
    [verifiedMetrics],
  );

  const selectedCircular = useMemo(
    () => state.circulars.find(c => c.id === selectedCircularId) ?? state.circulars[0] ?? null,
    [state.circulars, selectedCircularId],
  );

  const filteredCommittees = useMemo(() => {
    const q = committeeSearch.trim().toLowerCase();
    if (!q) return state.committees;
    return state.committees.filter(
      c =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.mandate.toLowerCase().includes(q),
    );
  }, [state.committees, committeeSearch]);

  const filteredPermissions = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    if (!q) return state.permissions;
    return state.permissions.filter(
      p =>
        p.staffName.toLowerCase().includes(q) ||
        p.specialty.toLowerCase().includes(q) ||
        p.reason.toLowerCase().includes(q) ||
        p.substituteTeacher.toLowerCase().includes(q),
    );
  }, [state.permissions, permSearch]);

  const guardWrite = (): boolean => {
    if (!canWrite) {
      toast.error("هذا النطاق للعرض فقط؛ التعديل متاح لمالك المدرسة أو مديرها فقط");
      return false;
    }
    return true;
  };

  // Handlers
  const handleAddCircular = () => {
    if (!guardWrite()) return;
    if (!circTitle.trim() || !circBody.trim()) {
      toast.error("يرجى إدخال عنوان التعميم ونصّه أولاً");
      return;
    }
    const id = `circ-${Date.now()}`;
    const newItem: InternalCircular = {
      id,
      number: circNumber.trim() || `${state.circulars.length + 1}`,
      date: circDate.trim() || state.header.hijriDate || "",
      title: circTitle.trim(),
      targetAudience: circTarget.trim() || "جميع المنسوبين",
      body: circBody.trim(),
      receipts: [],
    };
    setState(prev => ({ ...prev, circulars: [newItem, ...prev.circulars] }));
    setSelectedCircularId(id);
    setCircTitle("");
    setCircBody("");
    setCircNumber("");
    toast.success("تم إصدار التعميم الداخلي وإدراجه في السجل");
  };

  const handleToggleReceipt = (circularId: string, receiptId: string) => {
    if (!guardWrite()) return;
    setState(prev => ({
      ...prev,
      circulars: prev.circulars.map(c =>
        c.id !== circularId
          ? c
          : {
              ...c,
              receipts: c.receipts.map(r =>
                r.id !== receiptId
                  ? r
                  : {
                      ...r,
                      acknowledged: !r.acknowledged,
                      acknowledgedAt: !r.acknowledged ? prev.header.hijriDate || new Date().toLocaleDateString("ar-SA") : undefined,
                    },
              ),
            },
      ),
    }));
  };

  const handleAddReceiptStaff = (circularId: string) => {
    if (!guardWrite()) return;
    if (!newReceiptName.trim()) {
      toast.error("أدخل اسم المنسوب لإضافته في كشف التوقيع");
      return;
    }
    setState(prev => ({
      ...prev,
      circulars: prev.circulars.map(c =>
        c.id !== circularId
          ? c
          : {
              ...c,
              receipts: [
                ...c.receipts,
                {
                  id: `rcpt-${Date.now()}`,
                  staffName: newReceiptName.trim(),
                  role: newReceiptRole.trim() || "معلم",
                  acknowledged: false,
                },
              ],
            },
      ),
    }));
    setNewReceiptName("");
    toast.success("تمت إضافة المنسوب إلى كشف توقيع العلم");
  };

  const handlePrintCircular = (circular: InternalCircular) => {
    const html = buildCircularA4Html(circular, state.header);
    if (!openA4PrintWindow(html)) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لفتح معاينة الطباعة A4");
    }
  };

  const handleUpdateCommittee = (id: string, patch: Partial<SchoolCommitteeRecord>) => {
    if (!guardWrite()) return;
    setState(prev => ({
      ...prev,
      committees: prev.committees.map(c => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const handlePrintCommittee = (committee: SchoolCommitteeRecord) => {
    const html = buildCommitteeDecreeA4Html(committee, state.header);
    if (!openA4PrintWindow(html)) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لفتح قرار تشكيل اللجنة A4");
    }
  };

  const handleAddPermission = () => {
    if (!guardWrite()) return;
    if (!permStaffName.trim()) {
      toast.error("يرجى إدخال اسم المنسوب أولاً");
      return;
    }
    const item: StaffPermissionRecord = {
      id: `perm-${Date.now()}`,
      staffName: permStaffName.trim(),
      specialty: permSpecialty.trim() || "معلم",
      date: permDate.trim() || state.header.hijriDate || "",
      exitTime: permExitTime.trim() || "—",
      returnTime: permReturnTime.trim() || "—",
      reason: permReason.trim() || "—",
      substituteTeacher: permSubstitute.trim() || "—",
      waitingPeriod: permWaitingPeriod.trim() || "—",
      status: "قيد المراجعة",
    };
    setState(prev => ({ ...prev, permissions: [item, ...prev.permissions] }));
    setPermStaffName("");
    setPermSpecialty("");
    setPermReason("");
    setPermSubstitute("");
    setPermWaitingPeriod("");
    toast.success("تم تسجيل الاستئذان والتكليف بنجاح");
  };

  const handlePrintPermission = (record: StaffPermissionRecord) => {
    const html = buildPermissionSlipA4Html(record, state.header);
    if (!openA4PrintWindow(html)) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لفتح بطاقة الاستئذان A4");
    }
  };

  const tabs: Array<{ id: HubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "dashboard", label: "لوحة مؤشرات المدير", icon: LayoutDashboard },
    { id: "circulars", label: "التعاميم وتوقيع العلم", icon: Megaphone },
    { id: "committees", label: "اللجان المدرسية", icon: Users },
    { id: "permissions", label: "الاستئذان والتكليفات", icon: Clock },
  ];

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />

      <main className="lg:mr-72">
        <div className="mx-auto max-w-7xl px-3 pt-16 pb-5 sm:px-6 sm:pt-16 sm:pb-7 lg:py-7 space-y-5">
          {/* ═══ Hero Header & Explicit School Scope Switcher (A14) ═══ */}
          <section className="rounded-3xl bg-gradient-to-l from-teal-900 via-teal-800 to-emerald-800 px-5 py-6 text-white shadow-lg sm:p-7">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-teal-50">
                  <Building2 className="h-3.5 w-3.5 text-amber-300" />
                  مركز إدارة المدرسة التنفيذي — نطاق معزول لكل مدرسة
                </span>
                <h1
                  className="mt-2.5 text-2xl font-black sm:text-3xl"
                  style={{ fontFamily: "'Tajawal', sans-serif" }}
                >
                  لوحة القيادة المدرسية، التعاميم، اللجان، والاستئذان اليومي
                </h1>
                <p className="mt-1.5 text-xs leading-6 text-teal-50/90 sm:text-sm">
                  إدارة تشغيلية معزولة لكل مدرسة بحفظ سحابي محمي ضد تعارض التعديل المتزامن ومؤشرات مبنية على أعداد خام ومقامات حقيقية.
                </p>

                {/* Explicit School Context Switcher (A14) */}
                {isAuthenticated && orgs.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-white/20 bg-white/10 p-2.5">
                    <label className="flex flex-wrap items-center gap-2 text-xs font-bold text-teal-50">
                      <span>المدرسة النشطة:</span>
                      <select
                        aria-label="اختيار المدرسة النشطة"
                        data-testid="school-hub-org-switcher"
                        value={explicitOrgId ?? ""}
                        onChange={e => {
                          const parsed = Number(e.target.value);
                          setExplicitOrgId(Number.isInteger(parsed) && parsed > 0 ? parsed : null);
                        }}
                        className="min-h-9 rounded-xl border border-white/30 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                      >
                        {hasMultipleOrgs && <option value="">— اختر المدرسة صراحةً —</option>}
                        {orgs.map(org => (
                          <option key={org.id} value={org.id}>
                            {org.name} ({ROLE_LABEL_AR[org.role] ?? org.role})
                          </option>
                        ))}
                      </select>
                    </label>
                    {activeOrg && (
                      <span className="rounded-full border border-white/25 bg-white/15 px-2.5 py-1 text-[11px] font-bold text-teal-50">
                        صلاحيتك: {ROLE_LABEL_AR[activeOrg.role] ?? activeOrg.role}
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!isAuthenticated ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-bold text-teal-50">
                      <CloudOff className="h-3.5 w-3.5 shrink-0 text-amber-200" />
                      <span className="truncate">وضع المعاينة المحلي (سجّل الدخول للمزامنة)</span>
                    </span>
                  ) : needsSchoolSelection ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/20 px-3 py-1 text-[11px] font-bold text-amber-100">
                      <Building2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">اختر المدرسة أعلاه لفتح سحابتها المعزولة</span>
                    </span>
                  ) : !canWrite ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/20 px-3 py-1 text-[11px] font-bold text-amber-100">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">وضع عرض فقط (الحفظ لمدير المدرسة أو مالكها فقط)</span>
                    </span>
                  ) : saveHubMutation.isPending ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/20 px-3 py-1 text-[11px] font-bold text-amber-100">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      <span className="truncate">جاري الحفظ السحابي...</span>
                    </span>
                  ) : isCloudLoading ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-bold text-teal-50">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      <span className="truncate">جاري تحميل بيانات السحابة...</span>
                    </span>
                  ) : syncError || (hubStateQuery.isError && !cloudMeta?.savedAt) ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-500/20 px-3 py-1 text-[11px] font-bold text-rose-100">
                      <CloudOff className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{syncError ?? "تعذر المزامنة السحابية"}</span>
                    </span>
                  ) : (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-500/20 px-3 py-1 text-[11px] font-bold text-emerald-50">
                      <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-200" />
                      <span className="truncate">
                        متزامن سحابياً — {cloudMeta?.scopeLabel ?? (activeOrgId ? "سحابة المدرسة المشتركة" : "سحابة حسابك الشخصية")}
                        {cloudMeta ? ` (إصدار #${cloudMeta.version})` : ""}
                      </span>
                    </span>
                  )}
                  {isAuthenticated && !needsSchoolSelection && canWrite && (
                    <button
                      type="button"
                      disabled={saveHubMutation.isPending || isCloudLoading || Boolean(conflictMessage)}
                      onClick={() => void syncToCloud(state, true)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-white/30 bg-white/15 px-3 py-1 text-[11px] font-extrabold text-white transition hover:bg-white/25 disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3 w-3 shrink-0 ${saveHubMutation.isPending ? "animate-spin" : ""}`} />
                      حفظ سحابي الآن
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <button
                  type="button"
                  onClick={() => navigate("/self-evaluation")}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-amber-300 px-3.5 py-2 text-xs font-black text-slate-950 hover:bg-amber-200"
                >
                  <ClipboardCheck className="h-4 w-4 shrink-0" />
                  التقويم الذاتي
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/forms")}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-white/30 bg-white/15 px-3.5 py-2 text-xs font-bold text-white hover:bg-white/25"
                >
                  <FileText className="h-4 w-4 shrink-0" />
                  33 نموذجاً رسمياً A4
                </button>
              </div>
            </div>

            {/* Editable School Identity Strip */}
            {!needsSchoolSelection && (
              <div className="mt-4 grid grid-cols-1 gap-2 rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-xs sm:grid-cols-2 lg:grid-cols-5">
                <label className="block">
                  <span className="text-[10px] font-bold text-teal-100">إدارة التعليم</span>
                  <input
                    type="text"
                    disabled={!canWrite}
                    placeholder="أدخل إدارة التعليم"
                    value={state.header.educationDepartment}
                    onChange={e =>
                      setState(prev => ({
                        ...prev,
                        header: { ...prev.header, educationDepartment: e.target.value },
                      }))
                    }
                    className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none disabled:opacity-70"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-bold text-teal-100">اسم المدرسة</span>
                  <input
                    type="text"
                    disabled={!canWrite}
                    placeholder="اسم المدرسة الفعلي"
                    value={state.header.schoolName}
                    onChange={e =>
                      setState(prev => ({
                        ...prev,
                        header: { ...prev.header, schoolName: e.target.value },
                      }))
                    }
                    className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none disabled:opacity-70"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-bold text-teal-100">مدير المدرسة</span>
                  <input
                    type="text"
                    disabled={!canWrite}
                    placeholder="اسم مدير المدرسة"
                    value={state.header.principalName}
                    onChange={e =>
                      setState(prev => ({
                        ...prev,
                        header: { ...prev.header, principalName: e.target.value },
                      }))
                    }
                    className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none disabled:opacity-70"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-bold text-teal-100">الفترة / الفصل الدراسي</span>
                  <input
                    type="text"
                    disabled={!canWrite}
                    placeholder="مثال: الفصل الأول 1448 هـ"
                    value={state.header.academicTerm}
                    onChange={e =>
                      setState(prev => ({
                        ...prev,
                        header: { ...prev.header, academicTerm: e.target.value },
                      }))
                    }
                    className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none disabled:opacity-70"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-bold text-teal-100">التاريخ</span>
                  <input
                    type="text"
                    disabled={!canWrite}
                    placeholder="التاريخ الهجري أو الميلادي"
                    value={state.header.hijriDate}
                    onChange={e =>
                      setState(prev => ({
                        ...prev,
                        header: { ...prev.header, hijriDate: e.target.value },
                      }))
                    }
                    className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none disabled:opacity-70"
                  />
                </label>
              </div>
            )}
          </section>

          {/* ═══ Explicit Multi-School Gate (A14) ═══ */}
          {needsSchoolSelection && (
            <section
              role="region"
              aria-label="اختيار المدرسة المطلوبة"
              data-testid="school-hub-select-school-prompt"
              className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center shadow-xs"
            >
              <Building2 className="mx-auto h-9 w-9 text-amber-700" />
              <h2 className="mt-3 text-base font-black text-amber-950">
                اختر المدرسة المطلوبة للمتابعة
              </h2>
              <p className="mx-auto mt-1.5 max-w-xl text-xs leading-6 text-amber-900">
                حسابك مرتبط بأكثر من مدرسة نشطة ({orgs.length} مدارس). منعًا لاختلاط بيانات المدارس، اختر المدرسة التي تريد عرضها أو إدارتها صراحةً:
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {orgs.map(org => (
                  <button
                    key={org.id}
                    type="button"
                    onClick={() => setExplicitOrgId(org.id)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-teal-300 bg-white px-4 py-2 text-xs font-extrabold text-teal-900 shadow-xs transition hover:bg-teal-50"
                  >
                    <Building2 className="h-4 w-4 text-teal-700" />
                    <span>{org.name}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-700">
                      {ROLE_LABEL_AR[org.role] ?? org.role}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* ═══ CAS Conflict Recovery Banner (A14) ═══ */}
          {conflictMessage && (
            <ConflictRecoveryAlert
              title="تعارض في حفظ بيانات مركز المدرسة (409)"
              message={conflictMessage}
              onReload={handleReloadAfterConflict}
              reloadLabel="إعادة تحميل أحدث نسخة من السحابة"
              isReloading={hubStateQuery.isFetching}
              onCopyLocal={handleCopyLocalOnConflict}
              copiedLocal={copiedLocalOnConflict}
            />
          )}

          {!needsSchoolSelection && !canWrite && isAuthenticated && (
            <div
              role="status"
              data-testid="school-hub-readonly-notice"
              className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-950"
            >
              <Lock className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                أنت تستعرض مركز المدرسة بوضع القراءة فقط؛ تعديل التعاميم واللجان والاستئذان وحفظها متاح لمالك المدرسة أو مديرها فقط.
              </span>
            </div>
          )}

          {/* ═══ Tabs Bar ═══ */}
          {!needsSchoolSelection && (
            <>
              <nav
                aria-label="أقسام مركز إدارة المدرسة"
                className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-xs lg:grid-cols-4"
              >
                {tabs.map(tab => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                        isActive
                          ? "bg-teal-700 text-white shadow-xs"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </nav>

              {/* ═══ TAB 1: Principal Executive Dashboard (A30 Real Counts & Verified Denominators) ═══ */}
              {activeTab === "dashboard" && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <div className="text-xs font-bold text-slate-500">
                        الأعمال السحابية ({activeOrg ? activeOrg.name : "مساحتك الشخصية"})
                      </div>
                      <div className="mt-1.5 text-2xl font-black text-teal-800">{cloudWorksCount}</div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {isAuthenticated
                          ? "عدد خام — نسبة الإنجاز: غير محدد (بدون مستهدف عددي)"
                          : "سجّل الدخول لعرض مؤشرات السحابة"}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <div className="text-xs font-bold text-slate-500">المراجعات والاعتمادات</div>
                      <div className="mt-1.5 text-2xl font-black text-emerald-700">
                        {approvedReviewsCount}{" "}
                        <span className="text-xs font-bold text-amber-600">/ {pendingReviewsCount} معلّقة</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        المقام: {totalReviewsCount > 0 ? `${totalReviewsCount} طلب مراجعة` : "غير محدد"}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <div className="text-xs font-bold text-slate-500">التعاميم وتوقيع العلم</div>
                      <div className="mt-1.5 text-2xl font-black text-indigo-700">{circularReadRateLabel}</div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {state.circulars.length} تعميم ({ackReceipts} من {totalReceipts > 0 ? totalReceipts : "غير محدد"} توقيع)
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <div className="text-xs font-bold text-slate-500">اللجان والاستئذان</div>
                      <div className="mt-1.5 text-2xl font-black text-amber-700">
                        {activeCommitteesCount} / {state.committees.length}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {totalCommitteeMeetings} اجتماع (المستهدف:{" "}
                        {plannedCommitteeMeetingsForActive > 0 ? plannedCommitteeMeetingsForActive : "غير محدد"}) ·{" "}
                        {state.permissions.length} استئذان
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-black text-slate-900">
                            ملخص المؤشرات التشغيلية (أعداد خام ومقامات موثّقة)
                          </h2>
                          <p className="text-xs text-slate-500">
                            تُعرض الأعداد الفعلية مع مصدر المقام والفترة، ويُكتب «غير محدد» عند غياب هدف موثّق.
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          متوافق مع PDPL
                        </span>
                      </div>
                      <div className="h-56 w-full" dir="ltr">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={rawCountsChartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="pillar" tick={{ fontSize: 11 }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Bar dataKey="count" name="العدد الفعلي" fill="#0f766e" radius={[8, 8, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-slate-200">
                        <table className="w-full text-right text-xs">
                          <thead className="bg-slate-50 text-slate-700">
                            <tr>
                              <th className="p-2.5 font-bold">المؤشر</th>
                              <th className="p-2.5 font-bold">العدد الخام</th>
                              <th className="p-2.5 font-bold">المقام</th>
                              <th className="p-2.5 font-bold">النسبة</th>
                              <th className="p-2.5 font-bold">مصدر المقام والفترة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {verifiedMetrics.map(row => (
                              <tr key={row.key} className="border-t border-slate-100">
                                <td className="p-2.5 font-bold text-slate-900">{row.label}</td>
                                <td className="p-2.5 font-extrabold text-teal-800">{row.rawCount}</td>
                                <td className="p-2.5 text-slate-700">{row.denominator ?? "غير محدد"}</td>
                                <td className="p-2.5 font-bold text-slate-800">{row.percentDisplay}</td>
                                <td className="p-2.5 text-[11px] text-slate-600">
                                  {row.denominatorSource} · الفترة: {row.periodLabel}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 space-y-3">
                      <h2 className="text-sm font-black text-slate-900">انطلاق سريع لأهم مسارات المدير اليومية</h2>
                      <div className="grid grid-cols-1 gap-2">
                        {[
                          { label: "التقويم الذاتي المدرسي وخطط ETEC", path: "/self-evaluation", desc: "تقديرات اللجنة ورفع PDF التقويم الخارجي", icon: ClipboardCheck },
                          { label: "مركز المراجعات والاعتمادات الثابتة", path: "/reviews", desc: "اعتماد تقارير وملفات المعلمين بنسخ رسمية", icon: CheckCircle2 },
                          { label: "العمليات والقيادة (جداول الانتظار والمناوبة)", path: "/modules/leadership", desc: "تنظيم المناوبة اليومية والإشراف الصباحي", icon: Building2 },
                          { label: "مكتبة الـ 33 نموذجاً رسمياً A4 + AI", path: "/forms", desc: "تعبئة ذكية وطباعة فورية", icon: FileText },
                          { label: "استوديو المعلم والقيادة الذكي", path: "/studio", desc: "الحقائب التدريبية، العروض التقديمية، والتحضير", icon: Sparkles },
                        ].map(item => {
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.path}
                              type="button"
                              onClick={() => navigate(item.path)}
                              className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-right transition hover:border-teal-400 hover:bg-teal-50/50"
                            >
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
                                <Icon className="h-4 w-4" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-extrabold text-slate-900">{item.label}</div>
                                <div className="truncate text-[11px] text-slate-500">{item.desc}</div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-5 text-slate-600">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
                        <span>
                          تبدأ الحسابات الجديدة بسجلات فارغة تمامًا دون أسماء أو تواريخ أو نسب إنجاز افتراضية.
                        </span>
                      </div>
                    </section>
                  </div>
                </div>
              )}

              {/* ═══ TAB 2: Internal Circulars & Read Receipts ═══ */}
              {activeTab === "circulars" && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5 space-y-3">
                    <h2 className="flex items-center gap-2 text-sm font-black text-slate-900">
                      <Megaphone className="h-4 w-4 text-teal-700" />
                      إصدار تعميم داخلي جديد
                    </h2>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">رقم التعميم</span>
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={circNumber}
                          onChange={e => setCircNumber(e.target.value)}
                          placeholder="مثال: 1448/01"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">التاريخ</span>
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={circDate}
                          onChange={e => setCircDate(e.target.value)}
                          placeholder="تاريخ التعميم"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">عنوان التعميم</span>
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={circTitle}
                        onChange={e => setCircTitle(e.target.value)}
                        placeholder="مثال: تنظيم الإشراف اليومي والمناوبة للأسبوع العاشر"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">الفئة المستهدفة</span>
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={circTarget}
                        onChange={e => setCircTarget(e.target.value)}
                        placeholder="مثال: جميع منسوبي المدرسة"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">نص التعميم</span>
                      <textarea
                        rows={4}
                        disabled={!canWrite}
                        value={circBody}
                        onChange={e => setCircBody(e.target.value)}
                        placeholder="اكتب التوجيهات والتعليمات الرسمية..."
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs leading-5 outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!canWrite}
                      onClick={handleAddCircular}
                      className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                      إصدار التعميم وإضافته للسجل
                    </button>
                  </section>

                  <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-black text-slate-900">
                        سجل التعاميم وكشف توقيع العلم ({state.circulars.length})
                      </h2>
                      {selectedCircular && (
                        <button
                          type="button"
                          onClick={() => handlePrintCircular(selectedCircular)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          طباعة التعميم وكشف توقيع العلم A4
                        </button>
                      )}
                    </div>

                    {state.circulars.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                        لا توجد تعاميم مسجلة في هذه المدرسة بعد. أضف أول تعميم من النموذج المجاور.
                      </div>
                    ) : (
                      <>
                        <div className="flex gap-2 overflow-x-auto pb-1">
                          {state.circulars.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setSelectedCircularId(c.id)}
                              className={`shrink-0 rounded-xl border px-3 py-2 text-right text-xs font-bold transition ${
                                selectedCircular?.id === c.id
                                  ? "border-teal-600 bg-teal-50 text-teal-900"
                                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                              }`}
                            >
                              <div>رقم {c.number || "—"}</div>
                              <div className="max-w-44 truncate text-[11px] font-medium text-slate-500">{c.title}</div>
                            </button>
                          ))}
                        </div>

                        {selectedCircular && (
                          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <span className="rounded-md bg-teal-100 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                                  تعميم رقم {selectedCircular.number || "—"} {selectedCircular.date ? `— ${selectedCircular.date}` : ""}
                                </span>
                                <h3 className="mt-1.5 text-sm font-black text-slate-900">{selectedCircular.title}</h3>
                                <p className="text-[11px] text-slate-500">الفئة المستهدفة: {selectedCircular.targetAudience}</p>
                              </div>
                              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                                العلم: {selectedCircular.receipts.filter(r => r.acknowledged).length} /{" "}
                                {selectedCircular.receipts.length > 0 ? selectedCircular.receipts.length : "غير محدد"}
                              </span>
                            </div>
                            <p className="rounded-xl bg-white p-3 text-xs leading-6 text-slate-700 border border-slate-100">
                              {selectedCircular.body}
                            </p>

                            <div className="space-y-1.5">
                              <h4 className="text-xs font-extrabold text-slate-800">تتبع توقيع العلم للمنسوبين:</h4>
                              {selectedCircular.receipts.length === 0 && (
                                <p className="rounded-xl border border-dashed border-slate-200 bg-white p-3 text-xs text-slate-500">
                                  أضف المنسوبين المستهدفين أدناه لتسجيل توقيع العلم الفعلي.
                                </p>
                              )}
                              {selectedCircular.receipts.map(rcpt => (
                                <label
                                  key={rcpt.id}
                                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                                    rcpt.acknowledged
                                      ? "border-emerald-200 bg-emerald-50/80 text-emerald-950"
                                      : "border-slate-200 bg-white text-slate-800"
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      disabled={!canWrite}
                                      checked={rcpt.acknowledged}
                                      onChange={() => handleToggleReceipt(selectedCircular.id, rcpt.id)}
                                      className="h-4 w-4 accent-teal-700"
                                    />
                                    <div className="min-w-0">
                                      <div className="truncate font-bold">{rcpt.staffName}</div>
                                      <div className="truncate text-[11px] text-slate-500">{rcpt.role}</div>
                                    </div>
                                  </div>
                                  <span className="shrink-0 text-[11px] font-bold">
                                    {rcpt.acknowledged ? "تم العلم ✓" : "بانتظار العلم"}
                                  </span>
                                </label>
                              ))}
                            </div>

                            {canWrite && (
                              <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                                <input
                                  type="text"
                                  value={newReceiptName}
                                  onChange={e => setNewReceiptName(e.target.value)}
                                  placeholder="إضافة منسوب جديد للكشف..."
                                  className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-teal-500"
                                />
                                <input
                                  type="text"
                                  value={newReceiptRole}
                                  onChange={e => setNewReceiptRole(e.target.value)}
                                  placeholder="الصفة (معلم / إداري)"
                                  className="sm:w-36 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-teal-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleAddReceiptStaff(selectedCircular.id)}
                                  className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  إضافة
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </section>
                </div>
              )}

              {/* ═══ TAB 3: Regulatory Committees ═══ */}
              {activeTab === "committees" && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h2 className="text-sm font-black text-slate-900">
                        مركز اللجان والمجالس المدرسية ({activeCommitteesCount} مفعّلة من أصل {state.committees.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        فعّل اللجان المنعقدة فعليًا، حدّد رئيسها وأعضاءها وعدد اجتماعاتها الموثّقة، واطبع قرار التشكيل A4.
                      </p>
                    </div>
                    <div className="relative w-full sm:w-72">
                      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={committeeSearch}
                        onChange={e => setCommitteeSearch(e.target.value)}
                        placeholder="ابحث عن لجنة (التميز، الاختبارات، الأمن...)"
                        className="min-h-10 w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs outline-none focus:border-teal-500 focus:bg-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {filteredCommittees.map(committee => {
                      const isEditing = editingCommitteeId === committee.id;
                      return (
                        <article
                          key={committee.id}
                          className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-teal-300"
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                                  {committee.code}
                                </span>
                                <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                                  <input
                                    type="checkbox"
                                    disabled={!canWrite}
                                    checked={committee.active}
                                    onChange={() =>
                                      handleUpdateCommittee(committee.id, { active: !committee.active })
                                    }
                                    className="h-3.5 w-3.5 accent-teal-700"
                                  />
                                  <span>{committee.active ? "مفعّلة" : "غير مفعّلة"}</span>
                                </label>
                              </div>
                              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
                                <span>اجتماعات:</span>
                                <button
                                  type="button"
                                  disabled={!canWrite}
                                  aria-label="إنقاص عدد الاجتماعات"
                                  onClick={() =>
                                    handleUpdateCommittee(committee.id, {
                                      meetingsCount: Math.max(0, committee.meetingsCount - 1),
                                    })
                                  }
                                  className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-40"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="px-1 text-teal-800">{committee.meetingsCount}</span>
                                <button
                                  type="button"
                                  disabled={!canWrite}
                                  aria-label="زيادة عدد الاجتماعات"
                                  onClick={() =>
                                    handleUpdateCommittee(committee.id, {
                                      active: true,
                                      meetingsCount: committee.meetingsCount + 1,
                                      lastMeetingDate: state.header.hijriDate || new Date().toLocaleDateString("ar-SA"),
                                    })
                                  }
                                  className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-40"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </div>

                            <h3 className="text-base font-black text-slate-900">{committee.name}</h3>
                            <p className="text-[11px] leading-5 text-slate-600">{committee.mandate}</p>

                            <div className="rounded-xl bg-slate-50 p-2.5 text-xs space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-600">الرئيس:</span>
                                <span className="truncate font-extrabold text-slate-900">
                                  {committee.chairName || state.header.principalName || "غير محدد"}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                الأعضاء ({committee.members.length}):{" "}
                                {committee.members.length > 0 ? committee.members.join("، ") : "لم يُحدد أعضاء بعد"}
                              </div>
                            </div>

                            {isEditing && canWrite && (
                              <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
                                <label className="block">
                                  <span className="text-[11px] font-bold text-teal-900">اسم رئيس اللجنة</span>
                                  <input
                                    type="text"
                                    value={committee.chairName}
                                    onChange={e => handleUpdateCommittee(committee.id, { chairName: e.target.value })}
                                    placeholder={state.header.principalName || "اسم رئيس اللجنة"}
                                    className="mt-1 w-full rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs outline-none"
                                  />
                                </label>
                                <div className="flex flex-wrap gap-1.5">
                                  {committee.members.map((member, mIdx) => (
                                    <span
                                      key={`${committee.id}-m-${mIdx}`}
                                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700"
                                    >
                                      <span>{member}</span>
                                      <button
                                        type="button"
                                        aria-label={`حذف العضو ${member}`}
                                        onClick={() =>
                                          handleUpdateCommittee(committee.id, {
                                            members: committee.members.filter((_, i) => i !== mIdx),
                                          })
                                        }
                                        className="rounded p-0.5 text-rose-500 hover:bg-rose-50"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={newMemberInput}
                                    onChange={e => setNewMemberInput(e.target.value)}
                                    onKeyDown={e => {
                                      if (e.key === "Enter" && newMemberInput.trim()) {
                                        e.preventDefault();
                                        handleUpdateCommittee(committee.id, {
                                          active: true,
                                          members: [...committee.members, newMemberInput.trim()],
                                        });
                                        setNewMemberInput("");
                                      }
                                    }}
                                    placeholder="أضف اسم عضو جديد..."
                                    className="flex-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!newMemberInput.trim()) return;
                                      handleUpdateCommittee(committee.id, {
                                        active: true,
                                        members: [...committee.members, newMemberInput.trim()],
                                      });
                                      setNewMemberInput("");
                                    }}
                                    className="rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-bold text-white"
                                  >
                                    إضافة
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNewMemberInput("");
                                  setEditingCommitteeId(isEditing ? null : committee.id);
                                }}
                                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                              >
                                {isEditing ? "إغلاق التحرير" : "تحرير الأعضاء"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePrintCommittee(committee)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
                            >
                              <FileSignature className="h-3.5 w-3.5" />
                              طباعة قرار تشكيل اللجنة A4
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ═══ TAB 4: Staff Permissions & Assignments ═══ */}
              {activeTab === "permissions" && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-4 space-y-3">
                    <h2 className="flex items-center gap-2 text-sm font-black text-slate-900">
                      <Clock className="h-4 w-4 text-teal-700" />
                      تسجيل استئذان وتكليف جديد
                    </h2>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">اسم المنسوب</span>
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={permStaffName}
                        onChange={e => setPermStaffName(e.target.value)}
                        placeholder="الاسم الثلاثي"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">التخصص / الصفة</span>
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={permSpecialty}
                          onChange={e => setPermSpecialty(e.target.value)}
                          placeholder="رياضيات / إداري"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">التاريخ</span>
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={permDate}
                          onChange={e => setPermDate(e.target.value)}
                          placeholder="تاريخ الاستئذان"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">وقت الخروج</span>
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={permExitTime}
                          onChange={e => setPermExitTime(e.target.value)}
                          placeholder="مثال: 10:00 ص"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">وقت العودة</span>
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={permReturnTime}
                          onChange={e => setPermReturnTime(e.target.value)}
                          placeholder="مثال: 11:30 ص"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">سبب الاستئذان</span>
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={permReason}
                        onChange={e => setPermReason(e.target.value)}
                        placeholder="مراجعة طبية / ظرف عائلي / مهمة رسمية"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">المعلم البديل (الانتظار)</span>
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={permSubstitute}
                        onChange={e => setPermSubstitute(e.target.value)}
                        placeholder="اسم المعلم المكلف بتغطية الحصة"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">الحصة / الفصل</span>
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={permWaitingPeriod}
                        onChange={e => setPermWaitingPeriod(e.target.value)}
                        placeholder="مثال: الحصة الرابعة — سادس (ب)"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 disabled:bg-slate-50"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!canWrite}
                      onClick={handleAddPermission}
                      className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                      تسجيل الاستئذان
                    </button>
                  </section>

                  <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-8 space-y-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <h2 className="text-sm font-black text-slate-900">
                        سجل الاستئذانات والتكليفات ({filteredPermissions.length})
                      </h2>
                      <div className="relative w-full sm:w-64">
                        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={permSearch}
                          onChange={e => setPermSearch(e.target.value)}
                          placeholder="ابحث بالاسم أو البديل أو السبب..."
                          className="min-h-9 w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-9 pl-3 text-xs outline-none focus:border-teal-500 focus:bg-white"
                        />
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-teal-700 text-white">
                          <tr>
                            <th className="p-2.5 font-bold">المنسوب</th>
                            <th className="p-2.5 font-bold">التاريخ والوقت</th>
                            <th className="p-2.5 font-bold">السبب</th>
                            <th className="p-2.5 font-bold">البديل / الانتظار</th>
                            <th className="p-2.5 text-center font-bold">إجراءات</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredPermissions.map(rec => (
                            <tr key={rec.id} className="border-b border-slate-100 hover:bg-slate-50">
                              <td className="p-2.5">
                                <div className="font-bold text-slate-900">{rec.staffName}</div>
                                <div className="text-[11px] text-slate-500">{rec.specialty}</div>
                              </td>
                              <td className="p-2.5 text-slate-700">
                                <div>{rec.date || "—"}</div>
                                <div className="text-[11px] text-slate-500">
                                  {rec.exitTime} ← {rec.returnTime}
                                </div>
                              </td>
                              <td className="p-2.5 text-slate-700">{rec.reason}</td>
                              <td className="p-2.5 text-slate-700">
                                <div className="font-semibold">{rec.substituteTeacher}</div>
                                <div className="text-[11px] text-slate-500">{rec.waitingPeriod}</div>
                              </td>
                              <td className="p-2.5">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handlePrintPermission(rec)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-teal-50 px-2.5 py-1.5 text-[11px] font-bold text-teal-800 hover:bg-teal-100"
                                  >
                                    <Printer className="h-3.5 w-3.5" />
                                    بطاقة استئذان A4
                                  </button>
                                  {canWrite && (
                                    <button
                                      type="button"
                                      aria-label="حذف السجل"
                                      onClick={() =>
                                        setState(prev => ({
                                          ...prev,
                                          permissions: prev.permissions.filter(p => p.id !== rec.id),
                                        }))
                                      }
                                      className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                          {filteredPermissions.length === 0 && (
                            <tr>
                              <td colSpan={5} className="p-6 text-center text-slate-500">
                                لا توجد سجلات استئذان مسجلة بعد.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

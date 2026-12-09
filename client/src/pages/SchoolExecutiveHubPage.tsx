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
  LayoutDashboard,
  Loader2,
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
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import {
  createInitialCommitteesState,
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

const DEFAULT_HEADER: SchoolHeaderMeta = {
  educationDepartment: "الإدارة العامة للتعليم",
  schoolName: "المدرسة النموذجية",
  principalName: "أ. فهد بن سعد القحطاني",
  academicTerm: "الفصل الدراسي الثاني",
  hijriDate: "1447/08/15 هـ",
};

const DEFAULT_STAFF = [
  { name: "أ. عبدالله بن محمد العتيبي", role: "وكيل الشؤون التعليمية" },
  { name: "أ. خالد بن عبدالعزيز الدوسري", role: "الموجه الطلابي" },
  { name: "أ. سلطان بن ناصر السبيعي", role: "رائد النشاط" },
  { name: "أ. سعد بن إبراهيم الشمري", role: "معلم رياضيات" },
  { name: "أ. محمد بن علي الغامدي", role: "معلم لغة عربية" },
];

function createDefaultCirculars(): InternalCircular[] {
  return [
    {
      id: "circ-1",
      number: "1447/18",
      date: "1447/08/14 هـ",
      title: "الاستعداد المبكر لاختبارات نافس الوطنية وتفعيل الخطط العلاجية",
      targetAudience: "جميع المعلمين ولجنة التحصيل الدراسي",
      body: "إشارة إلى تعميم الإدارة العامة للتعليم بشأن الاستعداد المبكر لاختبارات نافس الوطنية، نأمل من جميع المعلمين تكثيف التدريبات الأسبوعية على مهارات القراءة والرياضيات والعلوم، وتوثيق الشواهد ونتائج الاختبارات التشخيصية عبر منصة سيرس قبل نهاية الأسبوع القادم.",
      receipts: DEFAULT_STAFF.map((s, idx) => ({
        id: `rcpt-${idx + 1}`,
        staffName: s.name,
        role: s.role,
        acknowledged: idx < 3,
        acknowledgedAt: idx < 3 ? "1447/08/14 هـ" : undefined,
      })),
    },
  ];
}

function createDefaultPermissions(): StaffPermissionRecord[] {
  return [
    {
      id: "perm-1001",
      staffName: "أ. سعد بن إبراهيم الشمري",
      specialty: "رياضيات",
      date: "1447/08/15 هـ",
      exitTime: "10:30 ص",
      returnTime: "12:00 م",
      reason: "مراجعة طبية موثقة",
      substituteTeacher: "أ. محمد بن علي الغامدي",
      waitingPeriod: "الحصة الخامسة — الصف الخامس (أ)",
      status: "معتمد",
    },
  ];
}

interface PersistedHubState {
  header: SchoolHeaderMeta;
  circulars: InternalCircular[];
  committees: SchoolCommitteeRecord[];
  permissions: StaffPermissionRecord[];
}

function createDefaultHubState(): PersistedHubState {
  return {
    header: DEFAULT_HEADER,
    circulars: createDefaultCirculars(),
    committees: createInitialCommitteesState(),
    permissions: createDefaultPermissions(),
  };
}

const DEFAULT_HUB_STATE_JSON = JSON.stringify(createDefaultHubState());

function loadHubState(): PersistedHubState {
  const fallback = createDefaultHubState();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedHubState>;
    return {
      header: { ...DEFAULT_HEADER, ...(parsed.header ?? {}) },
      circulars: Array.isArray(parsed.circulars) && parsed.circulars.length > 0 ? parsed.circulars : fallback.circulars,
      committees:
        Array.isArray(parsed.committees) && parsed.committees.length === 12
          ? parsed.committees
          : fallback.committees,
      permissions: Array.isArray(parsed.permissions) ? parsed.permissions : fallback.permissions,
    };
  } catch {
    return fallback;
  }
}

export default function SchoolExecutiveHubPage() {
  const [location, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState<HubTab>("dashboard");
  const [state, setState] = useState<PersistedHubState>(loadHubState);

  // Live cloud queries (enabled when authenticated)
  const worksQuery = trpc.domain.work.list.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const reviewsQuery = trpc.domain.review.list.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { enabled: isAuthenticated, retry: false });

  const activeOrgId = orgsQuery.data?.[0]?.id;
  const hubCloudEnabled = isAuthenticated && !orgsQuery.isLoading;
  const hubStateQuery = trpc.domain.schoolHub.getState.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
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
  const lastSyncedJsonRef = useRef<string | null>(null);
  const seededOrgNameRef = useRef(false);
  const [cloudMeta, setCloudMeta] = useState<{
    scopeLabel: string;
    version: number;
    savedAt: string | null;
  } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Hydrate from cloud when authenticated and cloud data arrives
  useEffect(() => {
    if (!isAuthenticated) {
      hydratedScopeRef.current = null;
      setHydratedScopeKey(null);
      lastSyncedJsonRef.current = null;
      seededOrgNameRef.current = false;
      setCloudMeta(null);
      setSyncError(null);
      return;
    }
    const cloud = hubStateQuery.data;
    if (!cloud) return;
    if (hydratedScopeRef.current === cloud.scopeKey) return;

    hydratedScopeRef.current = cloud.scopeKey;
    setCloudMeta({
      scopeLabel: cloud.scopeLabel,
      version: cloud.version,
      savedAt: cloud.updatedAt,
    });
    setSyncError(null);

    if (cloud.state) {
      const current = latestStateRef.current;
      const hydrated: PersistedHubState = {
        header: {
          ...DEFAULT_HEADER,
          ...(cloud.state.header ?? current.header),
        },
        circulars:
          cloud.state.circulars.length > 0 ? cloud.state.circulars : current.circulars,
        committees:
          cloud.state.committees.length > 0 ? cloud.state.committees : current.committees,
        permissions: cloud.state.permissions,
      };
      lastSyncedJsonRef.current = JSON.stringify(hydrated);
      seededOrgNameRef.current = true;
      setState(hydrated);
    } else {
      const currentJson = JSON.stringify(latestStateRef.current);
      if (currentJson === DEFAULT_HUB_STATE_JSON) {
        // Untouched default sample state — do not silently upload dummy data to a fresh cloud scope
        lastSyncedJsonRef.current = currentJson;
      } else {
        // User has local/offline edits or edited before hydration completed — allow auto-sync up to cloud
        lastSyncedJsonRef.current = null;
      }
    }
    setHydratedScopeKey(cloud.scopeKey);
  }, [isAuthenticated, hubStateQuery.data]);

  const isCloudLoading = isAuthenticated && (orgsQuery.isLoading || hubStateQuery.isLoading);

  const syncToCloud = useCallback(
    async (targetState: PersistedHubState, manual = false) => {
      if (!isAuthenticated || isCloudLoading) return;
      if (isSavingRef.current) {
        pendingSyncRef.current = true;
        return;
      }
      isSavingRef.current = true;
      try {
        const res = await saveMutateAsyncRef.current({
          organizationId: activeOrgId,
          state: targetState,
        });
        lastSyncedJsonRef.current = JSON.stringify(targetState);
        setCloudMeta({
          scopeLabel: res.scopeLabel,
          version: res.version,
          savedAt: res.savedAt,
        });
        setSyncError(null);
        if (manual) {
          toast.success(`تم الحفظ السحابي بنجاح (${res.scopeLabel})`);
        }
      } catch {
        setSyncError("تعذر الحفظ السحابي — تم الاحتفاظ بنسخة محلية");
        if (manual) {
          toast.error("تعذر الحفظ السحابي حالياً، وتم حفظ بياناتك محلياً بأمان");
        }
      } finally {
        isSavingRef.current = false;
        if (pendingSyncRef.current) {
          pendingSyncRef.current = false;
          const nextState = latestStateRef.current;
          if (JSON.stringify(nextState) !== lastSyncedJsonRef.current) {
            void syncToCloud(nextState, false);
          }
        }
      }
    },
    [activeOrgId, isAuthenticated, isCloudLoading],
  );

  // Debounced auto-sync to MySQL cloud (800ms after edits when authenticated)
  useEffect(() => {
    if (!isAuthenticated || !hubCloudEnabled || !hydratedScopeKey) return;
    const serialized = JSON.stringify(state);
    if (serialized === lastSyncedJsonRef.current) return;

    const timer = window.setTimeout(() => {
      void syncToCloud(state, false);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [state, isAuthenticated, hubCloudEnabled, hydratedScopeKey, syncToCloud]);

  // Seed primary org name once when cloud is empty and user has not customized default
  useEffect(() => {
    if (seededOrgNameRef.current || !hydratedScopeKey) return;
    const primaryOrg = orgsQuery.data?.[0];
    if (primaryOrg?.name && latestStateRef.current.header.schoolName === DEFAULT_HEADER.schoolName) {
      seededOrgNameRef.current = true;
      setState(prev => {
        const next = {
          ...prev,
          header: { ...prev.header, schoolName: primaryOrg.name },
        };
        if (lastSyncedJsonRef.current === DEFAULT_HUB_STATE_JSON) {
          lastSyncedJsonRef.current = JSON.stringify(next);
        }
        return next;
      });
    }
  }, [orgsQuery.data, hydratedScopeKey]);

  // Persist locally (PDPL-safe browser storage & instant offline/guest cache)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const serialized = JSON.stringify(state);
    if (serialized === DEFAULT_HUB_STATE_JSON && !window.localStorage.getItem(STORAGE_KEY)) {
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  // Tab 2: Circulars form state
  const [circNumber, setCircNumber] = useState(() => `1447/${state.circulars.length + 18}`);
  const [circDate, setCircDate] = useState(state.header.hijriDate);
  const [circTitle, setCircTitle] = useState("");
  const [circTarget, setCircTarget] = useState("جميع منسوبي المدرسة");
  const [circBody, setCircBody] = useState("");
  const [selectedCircularId, setSelectedCircularId] = useState<string>(state.circulars[0]?.id ?? "");
  const [newReceiptName, setNewReceiptName] = useState("");
  const [newReceiptRole, setNewReceiptRole] = useState("معلم");

  // Tab 3: Committees filter & inline edit
  const [committeeSearch, setCommitteeSearch] = useState("");
  const [editingCommitteeId, setEditingCommitteeId] = useState<string | null>(null);
  const [newMemberInput, setNewMemberInput] = useState("");

  // Tab 4: Permissions form & search
  const [permStaffName, setPermStaffName] = useState("");
  const [permSpecialty, setPermSpecialty] = useState("");
  const [permDate, setPermDate] = useState(state.header.hijriDate);
  const [permExitTime, setPermExitTime] = useState("10:00 ص");
  const [permReturnTime, setPermReturnTime] = useState("11:30 ص");
  const [permReason, setPermReason] = useState("");
  const [permSubstitute, setPermSubstitute] = useState("");
  const [permWaitingPeriod, setPermWaitingPeriod] = useState("");
  const [permSearch, setPermSearch] = useState("");

  // Aggregated KPIs
  const cloudWorksCount = worksQuery.data?.length ?? 0;
  const approvedReviewsCount = (reviewsQuery.data ?? []).filter(r => r.status === "approved").length;
  const pendingReviewsCount = (reviewsQuery.data ?? []).filter(r => r.status === "pending").length;
  const totalReviewsCount = reviewsQuery.data?.length ?? 0;
  const orgsCount = orgsQuery.data?.length ?? 0;

  const totalReceipts = useMemo(
    () => state.circulars.reduce((acc, c) => acc + c.receipts.length, 0),
    [state.circulars],
  );
  const ackReceipts = useMemo(
    () => state.circulars.reduce((acc, c) => acc + c.receipts.filter(r => r.acknowledged).length, 0),
    [state.circulars],
  );
  const circularReadRate = totalReceipts > 0 ? Math.round((ackReceipts / totalReceipts) * 100) : 0;

  const activeCommitteesCount = useMemo(
    () => state.committees.filter(c => c.active).length,
    [state.committees],
  );
  const totalCommitteeMeetings = useMemo(
    () => state.committees.reduce((acc, c) => acc + c.meetingsCount, 0),
    [state.committees],
  );

  const readinessChartData = useMemo(
    () => [
      {
        pillar: "اللجان (12)",
        percent: Math.round((activeCommitteesCount / 12) * 100),
      },
      {
        pillar: "توقيع التعاميم",
        percent: circularReadRate,
      },
      {
        pillar: "اجتماعات اللجان",
        percent: Math.min(100, Math.round((totalCommitteeMeetings / 36) * 100)),
      },
      {
        pillar: "الاعتمادات",
        percent: totalReviewsCount > 0 ? Math.round((approvedReviewsCount / totalReviewsCount) * 100) : 0,
      },
      {
        pillar: "الأعمال السحابية",
        percent: cloudWorksCount > 0 ? Math.min(100, cloudWorksCount * 15) : 0,
      },
    ],
    [activeCommitteesCount, circularReadRate, totalCommitteeMeetings, totalReviewsCount, approvedReviewsCount, cloudWorksCount],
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

  // Handlers
  const handleAddCircular = () => {
    if (!circTitle.trim() || !circBody.trim()) {
      toast.error("يرجى إدخال عنوان التعميم ونصّه أولاً");
      return;
    }
    const id = `circ-${Date.now()}`;
    const newItem: InternalCircular = {
      id,
      number: circNumber.trim() || `1447/${state.circulars.length + 1}`,
      date: circDate.trim() || state.header.hijriDate,
      title: circTitle.trim(),
      targetAudience: circTarget.trim() || "جميع المنسوبين",
      body: circBody.trim(),
      receipts: DEFAULT_STAFF.map((s, idx) => ({
        id: `${id}-r-${idx + 1}`,
        staffName: s.name,
        role: s.role,
        acknowledged: false,
      })),
    };
    setState(prev => ({ ...prev, circulars: [newItem, ...prev.circulars] }));
    setSelectedCircularId(id);
    setCircTitle("");
    setCircBody("");
    setCircNumber(`1447/${state.circulars.length + 19}`);
    toast.success("تم إصدار التعميم الداخلي وإدراجه في كشف توقيع العلم");
  };

  const handleToggleReceipt = (circularId: string, receiptId: string) => {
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
                      acknowledgedAt: !r.acknowledged ? prev.header.hijriDate : undefined,
                    },
              ),
            },
      ),
    }));
  };

  const handleAddReceiptStaff = (circularId: string) => {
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
    if (!permStaffName.trim()) {
      toast.error("يرجى إدخال اسم المنسوب أولاً");
      return;
    }
    const item: StaffPermissionRecord = {
      id: `perm-${Date.now()}`,
      staffName: permStaffName.trim(),
      specialty: permSpecialty.trim() || "معلم",
      date: permDate.trim() || state.header.hijriDate,
      exitTime: permExitTime.trim() || "10:00 ص",
      returnTime: permReturnTime.trim() || "نهاية الدوام",
      reason: permReason.trim() || "ظرف خاص / مراجعة",
      substituteTeacher: permSubstitute.trim() || "لا توجد حصص متعارضة",
      waitingPeriod: permWaitingPeriod.trim() || "—",
      status: "معتمد",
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
    { id: "committees", label: "اللجان المدرسية الـ 12", icon: Users },
    { id: "permissions", label: "الاستئذان والتكليفات", icon: Clock },
  ];

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />

      <main className="lg:mr-72">
        <div className="mx-auto max-w-7xl px-3 py-5 sm:px-6 sm:py-7 space-y-5">
          {/* ═══ Hero Header ═══ */}
          <section className="rounded-3xl bg-gradient-to-l from-teal-900 via-teal-800 to-emerald-800 px-5 py-6 text-white shadow-lg sm:p-7">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-teal-50">
                  <Building2 className="h-3.5 w-3.5 text-amber-300" />
                  مركز إدارة المدرسة التنفيذي — School Executive SaaS Hub
                </span>
                <h1
                  className="mt-2.5 text-2xl font-black sm:text-3xl"
                  style={{ fontFamily: "'Tajawal', sans-serif" }}
                >
                  لوحة القيادة المدرسية، التعاميم، اللجان الـ 12، والاستئذان اليومي
                </h1>
                <p className="mt-1.5 text-xs leading-6 text-teal-50/90 sm:text-sm">
                  إدارة تشغيلية موحدة لمدير المدرسة والوكلاء بترويسة وزارة التعليم الرسمية وطباعة A4 فورية مع مزامنة سحابية متعددة المستخدمين وحفظ محلي فوري متوافق مع PDPL.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!isAuthenticated ? (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-bold text-teal-50">
                      <CloudOff className="h-3.5 w-3.5 shrink-0 text-amber-200" />
                      <span className="truncate">وضع المعاينة المحلي (سجّل الدخول للمزامنة)</span>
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
                      <span className="truncate">تعذر المزامنة السحابية (محفوظ محلياً)</span>
                    </span>
                  ) : (
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-500/20 px-3 py-1 text-[11px] font-bold text-emerald-50">
                      <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-200" />
                      <span className="truncate">
                        متزامن سحابياً — {cloudMeta?.scopeLabel ?? (activeOrgId ? "سحابة المدرسة المشتركة" : "سحابة حسابك الشخصية")}
                      </span>
                    </span>
                  )}
                  {isAuthenticated && (
                    <button
                      type="button"
                      disabled={saveHubMutation.isPending || isCloudLoading}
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
            <div className="mt-4 grid grid-cols-1 gap-2 rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-xs sm:grid-cols-2 lg:grid-cols-4">
              <label className="block">
                <span className="text-[10px] font-bold text-teal-100">إدارة التعليم</span>
                <input
                  type="text"
                  value={state.header.educationDepartment}
                  onChange={e =>
                    setState(prev => ({
                      ...prev,
                      header: { ...prev.header, educationDepartment: e.target.value },
                    }))
                  }
                  className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold text-teal-100">اسم المدرسة</span>
                <input
                  type="text"
                  value={state.header.schoolName}
                  onChange={e =>
                    setState(prev => ({
                      ...prev,
                      header: { ...prev.header, schoolName: e.target.value },
                    }))
                  }
                  className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold text-teal-100">مدير المدرسة</span>
                <input
                  type="text"
                  value={state.header.principalName}
                  onChange={e =>
                    setState(prev => ({
                      ...prev,
                      header: { ...prev.header, principalName: e.target.value },
                    }))
                  }
                  className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold text-teal-100">التاريخ الهجري / الفصل</span>
                <input
                  type="text"
                  value={state.header.hijriDate}
                  onChange={e =>
                    setState(prev => ({
                      ...prev,
                      header: { ...prev.header, hijriDate: e.target.value },
                    }))
                  }
                  className="mt-0.5 w-full rounded-lg border border-white/20 bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none"
                />
              </label>
            </div>
          </section>

          {/* ═══ Tabs Bar ═══ */}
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

          {/* ═══ TAB 1: Principal Executive Dashboard ═══ */}
          {activeTab === "dashboard" && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="text-xs font-bold text-slate-500">الأعمال السحابية ({orgsCount || 1} مدرسة)</div>
                  <div className="mt-1.5 text-2xl font-black text-teal-800">{cloudWorksCount}</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {isAuthenticated ? "مزامنة مباشرة من سحابة أعمالي" : "سجّل الدخول لعرض مؤشرات السحابة"}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="text-xs font-bold text-slate-500">المراجعات والاعتمادات</div>
                  <div className="mt-1.5 text-2xl font-black text-emerald-700">
                    {approvedReviewsCount} <span className="text-xs font-bold text-amber-600">/ {pendingReviewsCount} معلّقة</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">إجمالي طلبات المراجعة: {totalReviewsCount}</div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="text-xs font-bold text-slate-500">التعاميم ونسبة العلم</div>
                  <div className="mt-1.5 text-2xl font-black text-indigo-700">{circularReadRate}%</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {state.circulars.length} تعميم ({ackReceipts} من {totalReceipts} توقيع)
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="text-xs font-bold text-slate-500">اللجان الـ 12 والاستئذان</div>
                  <div className="mt-1.5 text-2xl font-black text-amber-700">
                    {activeCommitteesCount} / 12
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {totalCommitteeMeetings} اجتماعاً · {state.permissions.length} استئذان مسجل
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-black text-slate-900">مؤشر الجاهزية والانضباط التشغيلي للمدرسة (%)</h2>
                      <p className="text-xs text-slate-500">قراءة حية تجمع مؤشرات اللجان والتعاميم والاعتمادات السحابية</p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      متوافق مع PDPL
                    </span>
                  </div>
                  <div className="h-60 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={readinessChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="pillar" tick={{ fontSize: 11 }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="percent" name="نسبة الجاهزية %" fill="#0f766e" radius={[8, 8, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 space-y-3">
                  <h2 className="text-sm font-black text-slate-900">انطلاق سريع لأهم مسارات المدير اليومية</h2>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { label: "التقويم الذاتي المدرسي وخطط ETEC الـ 4", path: "/self-evaluation", desc: "تقديرات اللجنة ورفع PDF التقويم الخارجي", icon: ClipboardCheck },
                      { label: "مركز المراجعات والاعتمادات الثابتة", path: "/reviews", desc: "اعتماد تقارير وملفات المعلمين بنسخ رسمية", icon: CheckCircle2 },
                      { label: "العمليات والقيادة (جداول الانتظار والمناوبة)", path: "/modules/leadership", desc: "تنظيم المناوبة اليومية والإشراف الصباحي", icon: Building2 },
                      { label: "مكتبة الـ 33 نموذجاً رسمياً A4 + AI", path: "/forms", desc: "تعبئة ذكية وطباعة فورية بشعار الوزارة", icon: FileText },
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
                      value={circNumber}
                      onChange={e => setCircNumber(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-600">التاريخ</span>
                    <input
                      type="text"
                      value={circDate}
                      onChange={e => setCircDate(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-[11px] font-bold text-slate-600">عنوان التعميم</span>
                  <input
                    type="text"
                    value={circTitle}
                    onChange={e => setCircTitle(e.target.value)}
                    placeholder="مثال: تنظيم الإشراف اليومي والمناوبة للأسبوع العاشر"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-slate-600">الفئة المستهدفة</span>
                  <input
                    type="text"
                    value={circTarget}
                    onChange={e => setCircTarget(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-slate-600">نص التعميم</span>
                  <textarea
                    rows={4}
                    value={circBody}
                    onChange={e => setCircBody(e.target.value)}
                    placeholder="اكتب التوجيهات والتعليمات الرسمية..."
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs leading-5 outline-none focus:border-teal-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleAddCircular}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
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
                      <div>رقم {c.number}</div>
                      <div className="max-w-44 truncate text-[11px] font-medium text-slate-500">{c.title}</div>
                    </button>
                  ))}
                </div>

                {selectedCircular && (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="rounded-md bg-teal-100 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                          تعميم رقم {selectedCircular.number} — {selectedCircular.date}
                        </span>
                        <h3 className="mt-1.5 text-sm font-black text-slate-900">{selectedCircular.title}</h3>
                        <p className="text-[11px] text-slate-500">الفئة المستهدفة: {selectedCircular.targetAudience}</p>
                      </div>
                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                        العلم: {selectedCircular.receipts.filter(r => r.acknowledged).length} / {selectedCircular.receipts.length}
                      </span>
                    </div>
                    <p className="rounded-xl bg-white p-3 text-xs leading-6 text-slate-700 border border-slate-100">
                      {selectedCircular.body}
                    </p>

                    <div className="space-y-1.5">
                      <h4 className="text-xs font-extrabold text-slate-800">تتبع توقيع العلم للمنسوبين:</h4>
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
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ═══ TAB 3: 12 Saudi MoE Regulatory Committees ═══ */}
          {activeTab === "committees" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    مركز اللجان والمجالس المدرسية الـ 12 (وفق الدليل التنظيمي لوزارة التعليم)
                  </h2>
                  <p className="text-xs text-slate-500">
                    حرّر رئيس وأعضاء كل لجنة، تابع عدد الاجتماعات، واطبع قرار التشكيل الرسمي A4 بضغطة واحدة.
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
                          <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                            {committee.code}
                          </span>
                          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
                            <span>اجتماعات:</span>
                            <button
                              type="button"
                              aria-label="إنقاص عدد الاجتماعات"
                              onClick={() =>
                                handleUpdateCommittee(committee.id, {
                                  meetingsCount: Math.max(0, committee.meetingsCount - 1),
                                })
                              }
                              className="rounded p-0.5 hover:bg-slate-200"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="px-1 text-teal-800">{committee.meetingsCount}</span>
                            <button
                              type="button"
                              aria-label="زيادة عدد الاجتماعات"
                              onClick={() =>
                                handleUpdateCommittee(committee.id, {
                                  meetingsCount: committee.meetingsCount + 1,
                                  lastMeetingDate: state.header.hijriDate,
                                })
                              }
                              className="rounded p-0.5 hover:bg-slate-200"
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
                              {committee.chairName || state.header.principalName || committee.chairRole}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            الأعضاء ({committee.members.length}): {committee.members.join("، ")}
                          </div>
                        </div>

                        {isEditing && (
                          <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
                            <label className="block">
                              <span className="text-[11px] font-bold text-teal-900">اسم رئيس اللجنة</span>
                              <input
                                type="text"
                                value={committee.chairName}
                                onChange={e => handleUpdateCommittee(committee.id, { chairName: e.target.value })}
                                placeholder={state.header.principalName}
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
                    value={permStaffName}
                    onChange={e => setPermStaffName(e.target.value)}
                    placeholder="أ. الاسم الثلاثي"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-600">التخصص / الصفة</span>
                    <input
                      type="text"
                      value={permSpecialty}
                      onChange={e => setPermSpecialty(e.target.value)}
                      placeholder="رياضيات / إداري"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-600">التاريخ</span>
                    <input
                      type="text"
                      value={permDate}
                      onChange={e => setPermDate(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-600">وقت الخروج</span>
                    <input
                      type="text"
                      value={permExitTime}
                      onChange={e => setPermExitTime(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-bold text-slate-600">وقت العودة</span>
                    <input
                      type="text"
                      value={permReturnTime}
                      onChange={e => setPermReturnTime(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="text-[11px] font-bold text-slate-600">سبب الاستئذان</span>
                  <input
                    type="text"
                    value={permReason}
                    onChange={e => setPermReason(e.target.value)}
                    placeholder="مراجعة طبية / ظرف عائلي / مهمة رسمية"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-slate-600">المعلم البديل (الانتظار)</span>
                  <input
                    type="text"
                    value={permSubstitute}
                    onChange={e => setPermSubstitute(e.target.value)}
                    placeholder="اسم المعلم المكلف بتغطية الحصة"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-slate-600">الحصة / الفصل</span>
                  <input
                    type="text"
                    value={permWaitingPeriod}
                    onChange={e => setPermWaitingPeriod(e.target.value)}
                    placeholder="مثال: الحصة الرابعة — سادس (ب)"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleAddPermission}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  <Plus className="h-4 w-4" />
                  اعتماد وتسجيل الاستئذان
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
                            <div>{rec.date}</div>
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
                            </div>
                          </td>
                        </tr>
                      ))}
                      {filteredPermissions.length === 0 && (
                        <tr>
                          <td colSpan={5} className="p-6 text-center text-slate-500">
                            لا توجد سجلات استئذان مطابقة.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

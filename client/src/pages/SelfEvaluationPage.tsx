import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudOff,
  Download,
  ExternalLink,
  FilePlus2,
  Filter,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  Users,
} from "lucide-react";
import { useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import EtecReportImporterCard from "@/components/EtecReportImporterCard";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { privateLocalStorage as localStorage } from "@/lib/private-browser-storage";
import { trpc } from "@/lib/trpc";
import {
  computeSelfEvaluationSummary,
  getApplicableIndicators,
  SELF_EVALUATION_DOMAINS,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SELF_EVALUATION_LEVELS,
  SELF_EVALUATION_STANDARDS,
  type ImprovementAction,
  type ImprovementActionStatus,
  type IndicatorAssessment,
  type SelfEvaluationCommitteeMember,
  type SelfEvaluationDomainKey,
  type SelfEvaluationLevel,
  type SelfEvaluationSchoolCategory,
} from "@shared/self-evaluation";

const actionStatusLabels: Record<ImprovementActionStatus, string> = {
  planned: "مخطط",
  in_progress: "قيد التنفيذ",
  executed_pending_measure: "منفّذ بانتظار القياس البعدي",
  closed: "مغلق ومعتمد",
  extended: "ممدد",
};

const schoolCategoryLabels: Record<SelfEvaluationSchoolCategory, string> = {
  government: "مدرسة حكومية",
  private_international: "مدرسة أهلية / عالمية",
};

const levelBadgeClasses: Record<SelfEvaluationLevel, string> = {
  1: "border-red-300 bg-red-50 text-red-900",
  2: "border-amber-300 bg-amber-50 text-amber-900",
  3: "border-teal-300 bg-teal-50 text-teal-900",
  4: "border-emerald-300 bg-emerald-50 text-emerald-900",
};

type IndicatorFilterMode = "all" | "unrated" | "gaps";
type SaveState = "idle" | "dirty" | "saving" | "saved" | "offline" | "conflict" | "error";

type SelfEvaluationLocalBackup = {
  baseRevision: number;
  updatedAt: string;
  schoolCategory: SelfEvaluationSchoolCategory;
  executiveSummary: string;
  committeeMembers: SelfEvaluationCommitteeMember[];
  assessments: Record<string, IndicatorAssessment>;
  improvementActions: ImprovementAction[];
};

const saveStateText: Record<SaveState, string> = {
  idle: "جاهز",
  dirty: "تغييرات غير محفوظة (محفوظة محليًا)",
  saving: "جارٍ الحفظ...",
  saved: "محفوظ في الخادم",
  offline: "غير متصل بالخادم",
  conflict: "يوجد تعارض مع نسخة أحدث",
  error: "تعذر الحفظ",
};

function cycleBackupKey(cycleId: number) {
  return `sers:self-evaluation:${cycleId}`;
}

function parseCycleBackup(cycleId: number): SelfEvaluationLocalBackup | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(cycleBackupKey(cycleId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SelfEvaluationLocalBackup>;
    if (!Number.isInteger(parsed.baseRevision) || typeof parsed.updatedAt !== "string") return null;
    if (!parsed.assessments || typeof parsed.assessments !== "object") return null;
    if (!Array.isArray(parsed.improvementActions)) return null;
    return {
      baseRevision: Number(parsed.baseRevision),
      updatedAt: parsed.updatedAt,
      schoolCategory: parsed.schoolCategory === "private_international" ? "private_international" : "government",
      executiveSummary: typeof parsed.executiveSummary === "string" ? parsed.executiveSummary : "",
      committeeMembers: Array.isArray(parsed.committeeMembers) ? parsed.committeeMembers : [],
      assessments: parsed.assessments,
      improvementActions: parsed.improvementActions,
    };
  } catch {
    return null;
  }
}

function sameSelfEvaluationContent(
  serverDraft: {
    schoolCategory?: SelfEvaluationSchoolCategory;
    executiveSummary: string;
    committeeMembers?: SelfEvaluationCommitteeMember[];
    assessments: Record<string, IndicatorAssessment>;
    improvementActions: ImprovementAction[];
  },
  backup: SelfEvaluationLocalBackup,
): boolean {
  return (
    (serverDraft.schoolCategory ?? "government") === backup.schoolCategory &&
    serverDraft.executiveSummary === backup.executiveSummary &&
    JSON.stringify(serverDraft.committeeMembers ?? []) === JSON.stringify(backup.committeeMembers) &&
    JSON.stringify(serverDraft.assessments) === JSON.stringify(backup.assessments) &&
    JSON.stringify(serverDraft.improvementActions) === JSON.stringify(backup.improvementActions)
  );
}

function readInitialCycleIdFromUrl(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const raw = new URLSearchParams(window.location.search).get("cycleId");
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export default function SelfEvaluationPage() {
  const [location, navigate] = useLocation();
  const [selectedCycleId, setSelectedCycleId] = useState<number | undefined>(() =>
    readInitialCycleIdFromUrl(),
  );
  const [activeDomain, setActiveDomain] = useState<SelfEvaluationDomainKey>("administration");
  const [indicatorFilter, setIndicatorFilter] = useState<IndicatorFilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [newTitle, setNewTitle] = useState("دورة التقويم الذاتي المدرسي وخطة التحسين");
  const [newOwnerType, setNewOwnerType] = useState<"organization" | "personal">("organization");
  const [newSchoolCategory, setNewSchoolCategory] =
    useState<SelfEvaluationSchoolCategory>("government");
  const [newOrgId, setNewOrgId] = useState<number | undefined>();
  const [newYearId, setNewYearId] = useState<number | undefined>();
  const [newTermId, setNewTermId] = useState<number | undefined>();

  // Editable cycle state
  const [revision, setRevision] = useState(1);
  const [schoolCategory, setSchoolCategory] =
    useState<SelfEvaluationSchoolCategory>("government");
  const [executiveSummary, setExecutiveSummary] = useState("");
  const [committeeMembers, setCommitteeMembers] = useState<SelfEvaluationCommitteeMember[]>([]);
  const [assessments, setAssessments] = useState<Record<string, IndicatorAssessment>>({});
  const [actions, setActions] = useState<ImprovementAction[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saveNotice, setSaveNotice] = useState("");
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [conflictState, setConflictState] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState(false);
  const [copiedLocalEdits, setCopiedLocalEdits] = useState(false);
  const [copyLocalError, setCopyLocalError] = useState(false);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);
  const pendingSyncOnReconnectRef = useRef(false);
  const backupBaseRevisionRef = useRef(1);
  const hydratedCycleRef = useRef<number | null>(null);
  const [frozenArtifact, setFrozenArtifact] = useState<{
    type: "pdf" | "docx";
    versionNumber: number;
    filename: string;
    downloadUrl: string;
  } | null>(null);
  const [exportError, setExportError] = useState("");

  const utils = trpc.useUtils();
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const yearsQuery = trpc.account.academicYears.useQuery(undefined, { retry: false });
  const assetsQuery = trpc.domain.asset.list.useQuery(undefined, { retry: false });
  const cyclesQuery = trpc.domain.selfEvaluation.listCycles.useQuery(undefined, { retry: false });

  const creatableOrgs = useMemo(
    () => (orgsQuery.data ?? []).filter(org => org.role === "owner" || org.role === "admin"),
    [orgsQuery.data],
  );

  useEffect(() => {
    if (!orgsQuery.data) return;
    if (creatableOrgs.length === 0 && newOwnerType === "organization") {
      setNewOwnerType("personal");
    } else if (creatableOrgs.length > 0 && !newOrgId) {
      setNewOrgId(creatableOrgs[0]!.id);
    }
  }, [orgsQuery.data, creatableOrgs, newOwnerType, newOrgId]);

  useEffect(() => {
    if (!cyclesQuery.data || cyclesQuery.data.length === 0) return;
    if (!selectedCycleId) {
      setSelectedCycleId(cyclesQuery.data[0]!.id);
    }
  }, [cyclesQuery.data, selectedCycleId]);

  const currentBackupPayload = useMemo<SelfEvaluationLocalBackup>(
    () => ({
      baseRevision: backupBaseRevisionRef.current,
      updatedAt: new Date().toISOString(),
      schoolCategory,
      executiveSummary,
      committeeMembers,
      assessments,
      improvementActions: actions,
    }),
    [schoolCategory, executiveSummary, committeeMembers, assessments, actions],
  );

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (selectedCycleId && localStorage.activeScope) {
        void localStorage.setItemDurably(
          cycleBackupKey(selectedCycleId),
          JSON.stringify({
            baseRevision: backupBaseRevisionRef.current,
            updatedAt: new Date().toISOString(),
            schoolCategory,
            executiveSummary,
            committeeMembers,
            assessments,
            improvementActions: actions,
          }),
        );
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty, selectedCycleId, schoolCategory, executiveSummary, committeeMembers, assessments, actions]);

  useEffect(() => {
    if (!selectedCycleId || hydratedCycleRef.current !== selectedCycleId) return;
    if (!dirty) return;
    if (!conflictState) {
      setSaveState(isOnline ? "dirty" : "offline");
    }
    if (!localStorage.activeScope) return;
    try {
      localStorage.setItem(cycleBackupKey(selectedCycleId), JSON.stringify(currentBackupPayload));
      setBackupError(false);
    } catch {
      setBackupError(true);
    }
  }, [selectedCycleId, dirty, conflictState, isOnline, currentBackupPayload]);

  const cycleQuery = trpc.domain.selfEvaluation.getCycle.useQuery(
    { workItemId: selectedCycleId ?? 0 },
    { enabled: Boolean(selectedCycleId), retry: false },
  );
  const canEdit = cycleQuery.data?.canEdit ?? false;
  const canManageCommittee = canEdit && (cycleQuery.data?.canManageCommittee ?? false);
  const editableDomain = cycleQuery.data?.editableDomain ?? null;
  const canEditAllDomains = canEdit && editableDomain === "all";
  const canEditActiveDomain = canEdit && (canEditAllDomains || editableDomain === activeDomain);
  const schoolMembers = cycleQuery.data?.schoolMembers ?? [];
  const schoolAssignments = cycleQuery.data?.schoolAssignments ?? [];

  useEffect(() => {
    setSaveNotice("");
  }, [selectedCycleId]);

  useEffect(() => {
    if (!cycleQuery.data) return;
    const cycleData = cycleQuery.data;
    const backup = parseCycleBackup(cycleData.work.id);
    if (backup && !sameSelfEvaluationContent(cycleData.draft, backup)) {
      setSchoolCategory(backup.schoolCategory);
      setExecutiveSummary(backup.executiveSummary);
      setCommitteeMembers(backup.committeeMembers);
      setAssessments(backup.assessments);
      setActions(backup.improvementActions);
      backupBaseRevisionRef.current = backup.baseRevision;
      setRevision(backup.baseRevision);
      setDirty(true);
      const isConflict = backup.baseRevision !== cycleData.draft.revision;
      setConflictState(isConflict);
      setConflictMessage(
        isConflict
          ? "تختلف مراجعة الخادم عن تعديلاتك المحفوظة محليًا (409). انسخ تعديلاتك المحلية أو اعتمد نسخة الخادم."
          : null,
      );
      setSaveState(isConflict ? "conflict" : navigator.onLine ? "dirty" : "offline");
    } else {
      try {
        if (localStorage.activeScope) {
          localStorage.removeItem(cycleBackupKey(cycleData.work.id));
        }
      } catch {
        // ignore
      }
      backupBaseRevisionRef.current = cycleData.draft.revision;
      setRevision(cycleData.draft.revision);
      setSchoolCategory(cycleData.draft.schoolCategory ?? "government");
      setExecutiveSummary(cycleData.draft.executiveSummary);
      setCommitteeMembers(cycleData.draft.committeeMembers ?? []);
      setAssessments(cycleData.draft.assessments);
      setActions(cycleData.draft.improvementActions);
      setDirty(false);
      setConflictState(false);
      setConflictMessage(null);
      setSaveState(navigator.onLine ? "saved" : "offline");
    }
    hydratedCycleRef.current = cycleData.work.id;
  }, [cycleQuery.data?.work.id, cycleQuery.data?.draft.revision]);

  const createCycleMutation = trpc.domain.selfEvaluation.createCycle.useMutation({
    onSuccess: async created => {
      await utils.domain.selfEvaluation.listCycles.invalidate();
      if (created?.work.id) {
        setSelectedCycleId(created.work.id);
      }
      setShowCreateForm(false);
    },
  });

  const saveCycleMutation = trpc.domain.selfEvaluation.saveCycle.useMutation({
    onSuccess: async result => {
      if (selectedCycleId) {
        try {
          if (localStorage.activeScope) {
            localStorage.removeItem(cycleBackupKey(selectedCycleId));
          }
        } catch {
          // ignore
        }
      }
      pendingSyncOnReconnectRef.current = false;
      backupBaseRevisionRef.current = result.draft.revision;
      setRevision(result.draft.revision);
      setSchoolCategory(result.draft.schoolCategory);
      setCommitteeMembers(result.draft.committeeMembers ?? []);
      setAssessments(result.draft.assessments);
      setActions(result.draft.improvementActions);
      setDirty(false);
      setConflictState(false);
      setConflictMessage(null);
      setSaveState("saved");
      setSaveNotice("تم حفظ تقييم المؤشرات وخطة التحسين بنجاح.");
      await Promise.all([
        utils.domain.selfEvaluation.listCycles.invalidate(),
        selectedCycleId
          ? utils.domain.selfEvaluation.getCycle.invalidate({ workItemId: selectedCycleId })
          : Promise.resolve(),
      ]);
    },
    onError: error => {
      if (isTrpcConflictError(error)) {
        setConflictState(true);
        setConflictMessage(extractConflictMessage(error));
        setSaveState("conflict");
      } else {
        setSaveState(navigator.onLine ? "error" : "offline");
      }
    },
  });

  const createActionReportMutation = trpc.domain.selfEvaluation.createActionReport.useMutation({
    onSuccess: async result => {
      backupBaseRevisionRef.current = result.draft.revision;
      setRevision(result.draft.revision);
      setActions(result.draft.improvementActions);
      setConflictState(false);
      setConflictMessage(null);
      await Promise.all([
        utils.domain.selfEvaluation.listCycles.invalidate(),
        utils.domain.work.list.invalidate(),
        selectedCycleId
          ? utils.domain.selfEvaluation.getCycle.invalidate({ workItemId: selectedCycleId })
          : Promise.resolve(),
      ]);
      navigate(`/work/${result.reportWorkItemId}/report`);
    },
    onError: error => {
      if (isTrpcConflictError(error)) {
        setConflictState(true);
        setConflictMessage(extractConflictMessage(error));
        setSaveState("conflict");
      }
    },
  });

  const approveActionClosureMutation = trpc.domain.selfEvaluation.approveActionClosure.useMutation({
    onSuccess: async result => {
      backupBaseRevisionRef.current = result.draft.revision;
      setRevision(result.draft.revision);
      setActions(result.draft.improvementActions);
      setDirty(false);
      setConflictState(false);
      setConflictMessage(null);
      setSaveState("saved");
      setSaveNotice("تم اعتماد إغلاق إجراء التحسين وتوثيق القياس البعدي بنجاح.");
      await Promise.all([
        utils.domain.selfEvaluation.listCycles.invalidate(),
        selectedCycleId
          ? utils.domain.selfEvaluation.getCycle.invalidate({ workItemId: selectedCycleId })
          : Promise.resolve(),
      ]);
    },
    onError: error => {
      if (isTrpcConflictError(error)) {
        setConflictState(true);
        setConflictMessage(extractConflictMessage(error));
        setSaveState("conflict");
      }
    },
  });

  const freezeVersionMutation = trpc.domain.selfEvaluation.freezeVersion.useMutation();
  const generatePdfMutation = trpc.domain.output.generatePrivatePdf.useMutation();
  const generateDocxMutation = trpc.workVersionDocx.generatePrivateDocx.useMutation();

  const handleFreezeAndExport = async (format: "pdf" | "docx") => {
    if (!selectedCycleId || dirty || conflictState) return;
    setExportError("");
    setFrozenArtifact(null);
    try {
      const frozen = await freezeVersionMutation.mutateAsync({
        workItemId: selectedCycleId,
        expectedRevision: revision,
        reason: "تجميد نسخة دورة التقويم الذاتي للتصدير الرسمي",
      });
      if (typeof frozen.cycleRevision === "number") {
        setRevision(frozen.cycleRevision);
        backupBaseRevisionRef.current = frozen.cycleRevision;
      }
      const generated =
        format === "pdf"
          ? await generatePdfMutation.mutateAsync({ workVersionId: frozen.id })
          : await generateDocxMutation.mutateAsync({ workVersionId: frozen.id });
      setFrozenArtifact({
        type: format,
        versionNumber: generated.versionNumber,
        filename: generated.filename,
        downloadUrl: generated.downloadUrl,
      });
      await Promise.all([
        utils.domain.selfEvaluation.listCycles.invalidate(),
        utils.domain.selfEvaluation.getCycle.invalidate({ workItemId: selectedCycleId }),
      ]);
    } catch (error) {
      if (isTrpcConflictError(error)) {
        setConflictState(true);
        setConflictMessage(extractConflictMessage(error));
        setSaveState("conflict");
      }
      setExportError(error instanceof Error ? error.message : "تعذر تجميد النسخة أو تصدير الملف.");
    }
  };

  const scopeYears = useMemo(
    () =>
      (yearsQuery.data ?? []).filter(year =>
        newOwnerType === "personal"
          ? year.ownerUserId !== null
          : year.organizationId === newOrgId,
      ),
    [yearsQuery.data, newOwnerType, newOrgId],
  );
  const chosenYear = useMemo(
    () => scopeYears.find(year => year.id === newYearId),
    [scopeYears, newYearId],
  );

  const scopedAssets = useMemo(() => {
    const cycleWork = cycleQuery.data?.work;
    if (!cycleWork) return [];
    return (assetsQuery.data ?? []).filter(asset =>
      cycleWork.ownerType === "personal"
        ? asset.ownerType === "personal"
        : asset.ownerType === "organization" &&
          asset.ownerOrganizationId === cycleWork.ownerOrganizationId,
    );
  }, [assetsQuery.data, cycleQuery.data?.work]);

  const linkedWorkMap = useMemo(
    () => new Map((cycleQuery.data?.linkedWorks ?? []).map(item => [item.id, item])),
    [cycleQuery.data?.linkedWorks],
  );

  const applicableIndicators = useMemo(
    () => getApplicableIndicators(schoolCategory),
    [schoolCategory],
  );

  const liveSummary = useMemo(
    () =>
      computeSelfEvaluationSummary({
        schemaVersion: 2,
        frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
        schoolCategory,
        revision,
        executiveSummary,
        assessments,
        improvementActions: actions,
        updatedAt: "",
      }),
    [schoolCategory, revision, executiveSummary, assessments, actions],
  );

  const domainIndicators = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    return applicableIndicators.filter(ind => {
      if (ind.domainKey !== activeDomain) return false;
      const level = assessments[ind.key]?.level ?? null;
      if (indicatorFilter === "unrated" && level !== null) return false;
      if (indicatorFilter === "gaps" && level !== 1 && level !== 2) return false;
      if (normalizedQuery) {
        const haystack =
          `${ind.code} ${ind.standardCode} ${ind.standardTitle} ${ind.title} ${ind.description}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [applicableIndicators, activeDomain, assessments, indicatorFilter, searchQuery]);

  const domainStandards = useMemo(
    () => SELF_EVALUATION_STANDARDS.filter(std => std.domainKey === activeDomain),
    [activeDomain],
  );

  const selectCycleWithGuard = (nextId: number | undefined) => {
    if (nextId === selectedCycleId) return;
    if (
      dirty &&
      typeof window !== "undefined" &&
      !window.confirm(
        "لديك تعديلات غير محفوظة في هذه الدورة. هل تريد المتابعة وتجاهل التعديلات غير المحفوظة؟",
      )
    ) {
      return;
    }
    setSelectedCycleId(nextId);
  };

  const updateAssessment = (indicatorKey: string, patch: Partial<IndicatorAssessment>) => {
    setDirty(true);
    setSaveNotice("");
    setAssessments(prev => {
      const current = prev[indicatorKey] ?? {
        indicatorKey,
        level: null,
        rationale: "",
        evidenceAssetIds: [],
      };
      return {
        ...prev,
        [indicatorKey]: { ...current, ...patch },
      };
    });
  };

  const addImprovementAction = (indicatorKey: string) => {
    const indicator = SELF_EVALUATION_INDICATORS.find(item => item.key === indicatorKey);
    const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDirty(true);
    setSaveNotice("");
    setActions(prev => [
      ...prev,
      {
        id,
        indicatorKey,
        goal: indicator ? `رفع مستوى تحقق مؤشر (${indicator.code}: ${indicator.title})` : "هدف تحسين",
        action: "",
        ownerName: "",
        ownerUserId: null,
        assignmentId: null,
        dueDate: "",
        status: "planned",
        linkedWorkItemId: null,
        unit: "",
        baseline: null,
        target: null,
        postMeasure: null,
        executionProofAssetId: null,
        postMeasureEvidenceAssetId: null,
        closureApproval: null,
      },
    ]);
  };

  const updateAction = (id: string, patch: Partial<ImprovementAction>) => {
    setDirty(true);
    setSaveNotice("");
    setActions(prev => prev.map(item => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeAction = (id: string) => {
    setDirty(true);
    setSaveNotice("");
    setActions(prev => prev.filter(item => item.id !== id));
  };

  const addCommitteeMember = () => {
    const id = `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDirty(true);
    setSaveNotice("");
    setCommitteeMembers(prev => [
      ...prev,
      {
        id,
        userId: null,
        name: "",
        roleTitle: prev.length === 0 ? "رئيس فريق التقويم الذاتي (مدير المدرسة)" : "عضو فريق التقويم الذاتي",
        assignedDomainKey: "all",
      },
    ]);
  };

  const updateCommitteeMember = (
    id: string,
    patch: Partial<SelfEvaluationCommitteeMember>,
  ) => {
    setDirty(true);
    setSaveNotice("");
    setCommitteeMembers(prev =>
      prev.map(item => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const removeCommitteeMember = (id: string) => {
    setDirty(true);
    setSaveNotice("");
    setCommitteeMembers(prev => prev.filter(item => item.id !== id));
  };

  const handleSave = () => {
    if (!selectedCycleId || conflictState) return;
    setSaveNotice("");
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (localStorage.activeScope) {
        void localStorage.setItemDurably(
          cycleBackupKey(selectedCycleId),
          JSON.stringify(currentBackupPayload),
        );
      }
      pendingSyncOnReconnectRef.current = true;
      setIsOnline(false);
      setSaveState("offline");
      setSaveNotice("أنت غير متصل بالخادم — حُفظت تعديلاتك محليًا بأمان وستتم مزامنتها عند عودة الاتصال.");
      return;
    }
    setSaveState("saving");
    saveCycleMutation.mutate({
      workItemId: selectedCycleId,
      expectedRevision: revision,
      schoolCategory: canManageCommittee ? schoolCategory : undefined,
      executiveSummary,
      committeeMembers: canManageCommittee ? committeeMembers : undefined,
      assessments,
      improvementActions: actions,
    });
  };

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (pendingSyncOnReconnectRef.current && dirty && !conflictState && selectedCycleId) {
        pendingSyncOnReconnectRef.current = false;
        setSaveState("saving");
        saveCycleMutation.mutate({
          workItemId: selectedCycleId,
          expectedRevision: revision,
          schoolCategory: canManageCommittee ? schoolCategory : undefined,
          executiveSummary,
          committeeMembers: canManageCommittee ? committeeMembers : undefined,
          assessments,
          improvementActions: actions,
        });
        return;
      }
      setSaveState(conflictState ? "conflict" : dirty ? "dirty" : "saved");
    };
    const onOffline = () => {
      setIsOnline(false);
      if (!conflictState) {
        setSaveState("offline");
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [
    dirty,
    conflictState,
    selectedCycleId,
    revision,
    canManageCommittee,
    schoolCategory,
    executiveSummary,
    committeeMembers,
    assessments,
    actions,
  ]);

  const copyLocalEdits = async () => {
    setCopyLocalError(false);
    const ratedLines = Object.values(assessments)
      .filter(item => item.level !== null || item.rationale.trim().length > 0)
      .map(item => `- ${item.indicatorKey} (المستوى: ${item.level ?? "غير مقيم"}): ${item.rationale}`);
    const actionLines = actions.map(
      item => `- [${item.indicatorKey}] ${item.goal}: ${item.action}`,
    );
    const textPayload = [
      executiveSummary ? `الملخص التنفيذي:\n${executiveSummary}` : "",
      ratedLines.length ? `تقييم المؤشرات:\n${ratedLines.join("\n")}` : "",
      actionLines.length ? `خطة التحسين:\n${actionLines.join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(
        textPayload || JSON.stringify(currentBackupPayload, null, 2),
      );
      setCopiedLocalEdits(true);
      window.setTimeout(() => setCopiedLocalEdits(false), 2500);
    } catch {
      setCopyLocalError(true);
    }
  };

  const reloadFromServer = async () => {
    if (!selectedCycleId) return;
    setIsReloadingConflict(true);
    try {
      if (localStorage.activeScope) {
        localStorage.removeItem(cycleBackupKey(selectedCycleId));
      }
      setConflictState(false);
      setConflictMessage(null);
      pendingSyncOnReconnectRef.current = false;
      await utils.domain.selfEvaluation.getCycle.invalidate({ workItemId: selectedCycleId });
      const fresh = await cycleQuery.refetch();
      if (fresh.isSuccess && fresh.data) {
        backupBaseRevisionRef.current = fresh.data.draft.revision;
        setRevision(fresh.data.draft.revision);
        setSchoolCategory(fresh.data.draft.schoolCategory ?? "government");
        setExecutiveSummary(fresh.data.draft.executiveSummary);
        setCommitteeMembers(fresh.data.draft.committeeMembers ?? []);
        setAssessments(fresh.data.draft.assessments);
        setActions(fresh.data.draft.improvementActions);
        setDirty(false);
        setSaveState(navigator.onLine ? "saved" : "offline");
        setSaveNotice("تم اعتماد نسخة الخادم الأحدث.");
      }
    } finally {
      setIsReloadingConflict(false);
    }
  };

  const handleExportCycleJson = () => {
    if (!cycleQuery.data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      framework: SELF_EVALUATION_FRAMEWORK_META,
      work: cycleQuery.data.work,
      summary: liveSummary,
      draft: {
        schemaVersion: 2,
        frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
        schoolCategory,
        revision,
        executiveSummary,
        committeeMembers,
        assessments,
        improvementActions: actions,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `sers-etec-self-evaluation-${cycleQuery.data.work.id}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
          <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="mr-12 min-w-0 sm:flex-1 lg:mr-0">
              <p className="text-xs font-bold text-teal-700">
                مساحة المدرسة
              </p>
              <h1
                className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                التقويم الذاتي وخطة التحسين المدرسي
              </h1>
              <p className="mt-2 max-w-3xl text-sm leading-7 text-slate-600">
                دوّن مبرر كل تقدير، واربطه بشواهده، ثم عيّن إجراءً لمتابعة الفجوة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateForm(value => !value)}
              className="inline-flex min-h-11 shrink-0 self-start items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-800 print:hidden"
            >
              <Plus className="h-4 w-4" />
              دورة تقويم جديدة
            </button>
          </header>

          <EtecReportImporterCard />

          <div
            role="note"
            className="flex items-start gap-3 rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs leading-6 text-teal-950"
          >
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
            <p className="min-w-0 [overflow-wrap:anywhere]">
              <strong>
                {SELF_EVALUATION_FRAMEWORK_META.titleAr} (الإصدار {SELF_EVALUATION_FRAMEWORK_META.version})
              </strong>{" "}
              {SELF_EVALUATION_FRAMEWORK_META.sourceNoteAr}
            </p>
          </div>

          {cycleQuery.data && !canEdit && (
            <p
              role="status"
              className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-6 text-slate-700"
            >
              يمكنك الاطلاع على تقديرات الدورة وخطة التحسين. تتطلب المساهمة دورة مفتوحة وتفويضًا ساريًا.
            </p>
          )}

          {(showCreateForm || (cyclesQuery.data && cyclesQuery.data.length === 0)) && (
            <section className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm sm:p-6 print:hidden">
              <h2 className="text-base font-bold text-slate-950">بدء دورة تقويم ذاتي وخطة تحسين</h2>
              <p className="mt-1 text-xs leading-6 text-slate-600">
                تحدد فئة المدرسة المؤشرات التي تدخل في حساب تغطية هذه الدورة.
              </p>
              <form
                className="mt-4 grid gap-4 sm:grid-cols-2"
                onSubmit={event => {
                  event.preventDefault();
                  createCycleMutation.mutate({
                    title: newTitle,
                    ownerType: newOwnerType,
                    schoolCategory: newSchoolCategory,
                    organizationId: newOwnerType === "organization" ? newOrgId : undefined,
                    academicYearId: newYearId,
                    academicTermId: newYearId ? newTermId : undefined,
                  });
                }}
              >
                <label className="min-w-0 text-xs font-bold text-slate-700 sm:col-span-2">
                  عنوان دورة التقويم الذاتي
                  <input
                    required
                    minLength={3}
                    maxLength={255}
                    value={newTitle}
                    onChange={e => setNewTitle(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal"
                  />
                </label>

                <label className="min-w-0 text-xs font-bold text-slate-700">
                  فئة المدرسة
                  <select
                    aria-label="تصنيف المدرسة"
                    value={newSchoolCategory}
                    onChange={e =>
                      setNewSchoolCategory(e.target.value as SelfEvaluationSchoolCategory)
                    }
                    className="mt-1.5 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal"
                  >
                    <option value="government">{schoolCategoryLabels.government}</option>
                    <option value="private_international">
                      {schoolCategoryLabels.private_international}
                    </option>
                  </select>
                </label>

                <label className="min-w-0 text-xs font-bold text-slate-700">
                  نطاق الملكية
                  <select
                    value={newOwnerType}
                    onChange={e => {
                      const next = e.target.value as "organization" | "personal";
                      setNewOwnerType(next);
                      setNewYearId(undefined);
                      setNewTermId(undefined);
                    }}
                    className="mt-1.5 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal"
                  >
                    {creatableOrgs.length > 0 && (
                      <option value="organization">مساحة المدرسة (مؤسسي)</option>
                    )}
                    <option value="personal">مساحتي الشخصية (إعداد فردي)</option>
                  </select>
                </label>

                {newOwnerType === "organization" && (
                  <label className="min-w-0 text-xs font-bold text-slate-700">
                    المدرسة
                    <select
                      required
                      value={newOrgId ?? ""}
                      onChange={e => {
                        setNewOrgId(Number(e.target.value) || undefined);
                        setNewYearId(undefined);
                        setNewTermId(undefined);
                      }}
                      className="mt-1.5 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal"
                    >
                      <option value="">اختر المدرسة</option>
                      {creatableOrgs.map(org => (
                        <option key={org.id} value={org.id}>
                          {org.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="min-w-0 text-xs font-bold text-slate-700">
                  العام الدراسي (اختياري)
                  <select
                    value={newYearId ?? ""}
                    onChange={e => {
                      setNewYearId(Number(e.target.value) || undefined);
                      setNewTermId(undefined);
                    }}
                    className="mt-1.5 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal"
                  >
                    <option value="">دون عام محدد</option>
                    {scopeYears.map(year => (
                      <option key={year.id} value={year.id}>
                        {year.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="min-w-0 text-xs font-bold text-slate-700">
                  الفصل الدراسي (اختياري)
                  <select
                    disabled={!chosenYear}
                    value={newTermId ?? ""}
                    onChange={e => setNewTermId(Number(e.target.value) || undefined)}
                    className="mt-1.5 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal disabled:opacity-50"
                  >
                    <option value="">دون فصل محدد</option>
                    {chosenYear?.terms.map(term => (
                      <option key={term.id} value={term.id}>
                        {term.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex flex-wrap items-center justify-end gap-3 sm:col-span-2">
                  {showCreateForm && (cyclesQuery.data?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowCreateForm(false)}
                      className="min-h-11 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700"
                    >
                      إلغاء
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={
                      createCycleMutation.isPending ||
                      (newOwnerType === "organization" && !newOrgId)
                    }
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {createCycleMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ClipboardCheck className="h-4 w-4" />
                    )}
                    إنشاء الدورة والبدء بالتقييم
                  </button>
                </div>
                {createCycleMutation.error && (
                  <p role="alert" className="text-xs text-red-700 sm:col-span-2">
                    {createCycleMutation.error.message}
                  </p>
                )}
              </form>
            </section>
          )}

          {cyclesQuery.isLoading && (
            <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-600">
              <Loader2 className="ml-2 h-4 w-4 animate-spin" />
              جاري تحميل دورات التقويم الذاتي...
            </div>
          )}

          {cyclesQuery.error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800"
            >
              <p>{cyclesQuery.error.message}</p>
              <button
                type="button"
                disabled={cyclesQuery.isFetching}
                onClick={() => void cyclesQuery.refetch()}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" /> إعادة المحاولة
              </button>
            </div>
          )}

          {cyclesQuery.data && cyclesQuery.data.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 print:hidden">
              <div className="flex flex-col gap-4">
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <label className="flex min-w-0 flex-col gap-1.5 text-xs font-bold text-slate-700">
                    <span>الدورة النشطة</span>
                    <select
                      aria-label="اختيار دورة التقويم الذاتي"
                      value={selectedCycleId ?? ""}
                      onChange={e => selectCycleWithGuard(Number(e.target.value) || undefined)}
                      className="w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-900"
                    >
                      {cyclesQuery.data.map(item => (
                        <option key={item.id} value={item.id}>
                          {item.title} —{" "}
                          {item.ownerType === "organization"
                            ? item.organizationName || "مدرسة"
                            : "شخصي"}{" "}
                          ({item.summary.ratedIndicators}/{item.summary.totalIndicators} مؤشر)
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex min-w-0 flex-col gap-1.5 text-xs font-bold text-slate-700">
                    <span>فئة المؤشرات المطبقة</span>
                    <select
                      aria-label="فئة المؤشرات المطبقة"
                      disabled={!canManageCommittee}
                      value={schoolCategory}
                      onChange={e => {
                        setDirty(true);
                        setSaveNotice("");
                        setSchoolCategory(e.target.value as SelfEvaluationSchoolCategory);
                      }}
                      className="w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 disabled:opacity-60"
                    >
                      <option value="government">{schoolCategoryLabels.government}</option>
                      <option value="private_international">
                        {schoolCategoryLabels.private_international}
                      </option>
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <div
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                    className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
                      saveState === "saved"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : saveState === "conflict"
                          ? "border-amber-200 bg-amber-50 text-amber-900"
                          : saveState === "error"
                            ? "border-red-200 bg-red-50 text-red-700"
                            : saveState === "offline"
                              ? "border-slate-300 bg-slate-100 text-slate-700"
                              : "border-teal-200 bg-teal-50 text-teal-800"
                    }`}
                  >
                    {saveState === "saving" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : saveState === "offline" ? (
                      <CloudOff className="h-4 w-4" />
                    ) : saveState === "saved" ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : saveState === "conflict" ? (
                      <ShieldAlert className="h-4 w-4" />
                    ) : (
                      <Cloud className="h-4 w-4" />
                    )}
                    {saveStateText[saveState]}
                  </div>
                  {cycleQuery.data && (
                    <>
                      <button
                        type="button"
                        onClick={handleExportCycleJson}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-4 w-4 text-teal-700" />
                        تصدير JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleFreezeAndExport("pdf")}
                        disabled={!canManageCommittee || dirty || freezeVersionMutation.isPending || generatePdfMutation.isPending}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
                      >
                        <Download className="h-4 w-4 text-teal-700" />
                        تجميد وتصدير PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleFreezeAndExport("docx")}
                        disabled={!canManageCommittee || dirty || freezeVersionMutation.isPending || generateDocxMutation.isPending}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
                      >
                        <Download className="h-4 w-4 text-teal-700" />
                        تجميد وتصدير DOCX
                      </button>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <Printer className="h-4 w-4 text-teal-700" />
                        طباعة
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={!canEdit || !dirty || conflictState || saveCycleMutation.isPending}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
                  >
                    {saveCycleMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    حفظ التقييم وخطة التحسين
                  </button>
                </div>
              </div>
              {dirty && (
                <p className="mt-2 text-[11px] font-semibold text-amber-800">
                  توجد تعديلات محلية غير محفوظة بعد — اضغط «حفظ التقييم وخطة التحسين» لتثبيتها.
                </p>
              )}
              {saveNotice && (
                <p
                  role="status"
                  className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900"
                >
                  {saveNotice}
                </p>
              )}
              {backupError && (
                <p role="alert" className="mt-3 text-xs font-bold text-amber-900">
                  تعذّر تحديث نسخة الاسترداد المشفرة على هذا الجهاز. أبقِ الصفحة مفتوحة حتى يكتمل الحفظ في الخادم.
                </p>
              )}
              {conflictState && (
                <ConflictRecoveryAlert
                  className="mt-3"
                  message={
                    conflictMessage ||
                    "تختلف مراجعة الخادم عن مسودتك المحلية. انسخ تعديلاتك المحلية أولًا ثم اعتمد نسخة الخادم الأحدث."
                  }
                  onCopyLocal={() => void copyLocalEdits()}
                  copiedLocal={copiedLocalEdits}
                  copyLocalError={copyLocalError}
                  onReload={() => void reloadFromServer()}
                  isReloading={isReloadingConflict}
                />
              )}
              {saveCycleMutation.error && !conflictState && (
                <p
                  role="alert"
                  className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-800"
                >
                  {saveCycleMutation.error.message}
                </p>
              )}
              {exportError && (
                <p
                  role="alert"
                  className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-800"
                >
                  {exportError}
                </p>
              )}
              {frozenArtifact && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
                  <span>
                    تم تجميد النسخة {frozenArtifact.versionNumber} وتجهيز ملف {frozenArtifact.type.toUpperCase()} الرسمي.
                  </span>
                  <a
                    href={frozenArtifact.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    download={frozenArtifact.filename}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-white hover:bg-emerald-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    تنزيل {frozenArtifact.filename}
                  </a>
                </div>
              )}
            </section>
          )}

          {selectedCycleId && cycleQuery.isLoading && (
            <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-600">
              <Loader2 className="ml-2 h-4 w-4 animate-spin" />
              جاري تحميل مؤشرات الدورة...
            </div>
          )}

          {selectedCycleId && cycleQuery.error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800"
            >
              <p>{cycleQuery.error.message}</p>
              <button
                type="button"
                disabled={cycleQuery.isFetching}
                onClick={() => void cycleQuery.refetch()}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" /> إعادة المحاولة
              </button>
            </div>
          )}

          {cycleQuery.data && (
            <>
              {/* Live Weighted Summary Metrics */}
              <section
                className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
                aria-label="ملخص التقويم الذاتي"
              >
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-bold text-slate-600">متوسط تقديرات المؤشرات المقيّمة</p>
                  <p className="mt-2 text-2xl font-black text-teal-800">
                    {liveSummary.ratedAverageLevel === null ? "—" : `${liveSummary.ratedAverageLevel} من 4`}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    {liveSummary.ratedIndicators === 0
                      ? "لم يُسجّل تقدير مبرر بعد"
                      : `متوسط حسابي داخلي لـ ${liveSummary.ratedIndicators} من ${liveSummary.totalIndicators} مؤشرًا`}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-bold text-slate-600">تغطية المؤشرات المنطبقة على المدرسة</p>
                  <p className="mt-2 text-2xl font-black text-slate-900">
                    {liveSummary.ratedIndicators} / {liveSummary.totalIndicators}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    نسبة المؤشرات ذات التقدير المبرر {liveSummary.completionPercent}%
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-bold text-slate-600">فجوات الأولوية (التهيئة/الانطلاق)</p>
                  <p className="mt-2 text-2xl font-black text-amber-800">
                    {liveSummary.gapIndicatorKeys.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    غير مغطاة بإجراء تحسين: {liveSummary.uncoveredGapIndicatorKeys.length}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-bold text-slate-600">إجراءات خطة التحسين</p>
                  <p className="mt-2 text-2xl font-black text-emerald-800">
                    {liveSummary.actionCounts.closed} / {liveSummary.actionCounts.total}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    تقارير تنفيذ مرتبطة: {liveSummary.actionCounts.linkedWorks}
                  </p>
                </div>
              </section>

              {/* Uncovered Gap Alert */}
              {liveSummary.uncoveredGapIndicatorKeys.length > 0 && (
                <section className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-950">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                  <div className="min-w-0">
                    <p className="font-bold">
                      تنبيه خطة التحسين: يوجد ({liveSummary.uncoveredGapIndicatorKeys.length}) مؤشر في مستوى «التهيئة» أو «الانطلاق» بلا إجراء محدد المسؤول والموعد
                    </p>
                    <p className="mt-1">
                      حدّد خطوة العمل ومسؤولها وموعد استحقاقها لمتابعة كل فجوة.
                    </p>
                  </div>
                </section>
              )}

              {/* Self-Evaluation & Excellence Committee (R09 / NEXT-19) */}
              <section
                aria-label="فريق التقويم الذاتي والتميز المدرسي"
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-700">
                      <Users className="h-4 w-4" /> الحوكمة المؤسسية للدورة
                    </p>
                    <h2 className="mt-1 text-base font-bold text-slate-950 sm:text-lg">
                      فريق / لجنة التقويم الذاتي والتميز المدرسي
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-slate-600">
                      توثيق أعضاء لجنة التقويم الذاتي وتوزيع المجالات عليهم؛ عند ربط عضو نشط من المدرسة بحسابه في اللجنة يُفوّض تلقائيًا بتعديل مؤشرات المجال المسند إليه وإجراءاته.
                    </p>
                  </div>
                  {canManageCommittee && (
                    <button
                      type="button"
                      onClick={addCommitteeMember}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 print:hidden"
                    >
                      <Plus className="h-4 w-4" />
                      + إضافة عضو للجنة
                    </button>
                  )}
                </div>

                {committeeMembers.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-slate-200 px-4 py-4 text-xs text-slate-600">
                    لم يُسجّل أعضاء لجنة التقويم الذاتي بعد (اختياري — يُوصى بتشكيل اللجنة قبل بدء التقييم).
                  </p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {committeeMembers.map(member => (
                      <div
                        key={member.id}
                        className="grid gap-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 sm:grid-cols-4"
                      >
                        {canManageCommittee && schoolMembers.length > 0 && (
                          <label className="min-w-0 text-xs font-bold text-slate-700">
                            ربط بعضو المدرسة (تفويض)
                            <select
                              aria-label="ربط بعضو المدرسة"
                              value={member.userId ?? ""}
                              onChange={e => {
                                const uid = Number(e.target.value) || null;
                                const picked = uid
                                  ? schoolMembers.find(sm => sm.userId === uid)
                                  : undefined;
                                updateCommitteeMember(member.id, {
                                  userId: uid,
                                  ...(picked?.name && !member.name.trim()
                                    ? { name: picked.name }
                                    : {}),
                                });
                              }}
                              className="mt-1 w-full min-w-0 max-w-full truncate rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal"
                            >
                              <option value="">عضو خارجي / بدون ربط حساب</option>
                              {schoolMembers.map(sm => (
                                <option key={sm.userId} value={sm.userId}>
                                  {sm.name || `عضو #${sm.userId}`} ({sm.role})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        <label className="min-w-0 text-xs font-bold text-slate-700">
                          اسم العضو (مطلوب)
                          <input
                            required
                            disabled={!canManageCommittee}
                            value={member.name}
                            onChange={e => updateCommitteeMember(member.id, { name: e.target.value })}
                            placeholder="الاسم الثلاثي..."
                            className="mt-1 w-full min-w-0 max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal disabled:opacity-70"
                          />
                        </label>

                        <label className="min-w-0 text-xs font-bold text-slate-700">
                          الصفة في اللجنة
                          <input
                            disabled={!canManageCommittee}
                            value={member.roleTitle}
                            onChange={e =>
                              updateCommitteeMember(member.id, { roleTitle: e.target.value })
                            }
                            placeholder="رئيس اللجنة / منسق الجودة..."
                            className="mt-1 w-full min-w-0 max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal disabled:opacity-70"
                          />
                        </label>

                        <div className="flex min-w-0 items-end gap-2">
                          <label className="min-w-0 flex-1 text-xs font-bold text-slate-700">
                            المجال المسند
                            <select
                              disabled={!canManageCommittee}
                              value={member.assignedDomainKey}
                              onChange={e =>
                                updateCommitteeMember(member.id, {
                                  assignedDomainKey: e.target.value as
                                    | SelfEvaluationDomainKey
                                    | "all",
                                })
                              }
                              className="mt-1 w-full min-w-0 max-w-full truncate rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal disabled:opacity-70"
                            >
                              <option value="all">جميع المجالات الأربعة</option>
                              {SELF_EVALUATION_DOMAINS.map(d => (
                                <option key={d.key} value={d.key}>
                                  {d.title}
                                </option>
                              ))}
                            </select>
                          </label>
                          {canManageCommittee && (
                            <button
                              type="button"
                              aria-label={`حذف عضو اللجنة ${member.name || member.id}`}
                              onClick={() => removeCommitteeMember(member.id)}
                              className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg text-red-700 hover:bg-red-50 print:hidden"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Domain Tabs & Standards / Indicators */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-teal-700">
                      {SELF_EVALUATION_DOMAINS.length} مجالات · {SELF_EVALUATION_STANDARDS.length} معايير · {liveSummary.totalIndicators} مؤشرًا في هذه الدورة
                    </p>
                    <h2 className="mt-1 text-lg font-bold text-slate-950">
                      تقييم المؤشرات وربط الشواهد
                    </h2>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    {cycleQuery.data.work.ownerType === "organization" ? (
                      <Building2 className="h-4 w-4 text-teal-700" />
                    ) : (
                      <UserRound className="h-4 w-4 text-teal-700" />
                    )}
                    <span>
                      الشواهد المتاحة في هذه المساحة: <strong>{scopedAssets.length}</strong>
                    </span>
                  </div>
                </div>

                <div
                  className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
                  role="tablist"
                  aria-label="مجالات التقويم الذاتي"
                >
                  {SELF_EVALUATION_DOMAINS.map(domain => {
                    const domainStat = liveSummary.domains.find(d => d.domainKey === domain.key);
                    const isActive = activeDomain === domain.key;
                    return (
                      <button
                        key={domain.key}
                        role="tab"
                        aria-selected={isActive}
                        type="button"
                        onClick={() => setActiveDomain(domain.key)}
                        className={`rounded-xl border p-3.5 text-right transition ${
                          isActive
                            ? "border-teal-600 bg-teal-50/80 text-teal-950 shadow-sm"
                            : "border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100/70"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-sm font-bold">{domain.title}</span>
                        </div>
                        <p className="mt-2 text-xs text-slate-600">
                          مقيّم {domainStat?.ratedCount ?? 0}/{domainStat?.totalCount ?? 0}
                          {domainStat?.averageLevel != null && ` · متوسط التقدير ${domainStat.averageLevel} من 4`}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Filter & Search Bar */}
                <div className="mt-4 flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between print:hidden">
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية المؤشرات">
                    <Filter className="ml-1 h-3.5 w-3.5 text-slate-500" />
                    {(
                      [
                        { id: "all", label: "الكل" },
                        { id: "unrated", label: "غير مقيّم" },
                        { id: "gaps", label: "فجوات التحسين" },
                      ] as const
                    ).map(tab => (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={indicatorFilter === tab.id}
                        onClick={() => setIndicatorFilter(tab.id)}
                        className={`min-h-9 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                          indicatorFilter === tab.id
                            ? "bg-teal-700 text-white shadow-sm"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <label className="relative flex min-w-0 flex-1 items-center sm:max-w-xs">
                    <Search className="pointer-events-none absolute right-3 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="search"
                      aria-label="بحث في المؤشرات بالرمز أو النص"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="بحث برمز المؤشر (1-1-1-1) أو نصه..."
                      className="min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white py-1.5 pr-8 pl-3 text-xs text-slate-800 outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                    />
                  </label>
                </div>

                {domainIndicators.length === 0 ? (
                  <div className="mt-6 rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-600">
                    لا توجد مؤشرات مطابقة لفلتر التصفية أو البحث الحالي في هذا المجال.
                  </div>
                ) : (
                  <div className="mt-6 space-y-6">
                    {domainStandards.map(standard => {
                      const stdIndicators = domainIndicators.filter(
                        ind => ind.standardCode === standard.code,
                      );
                      if (stdIndicators.length === 0) return null;

                      return (
                        <div key={standard.code} className="space-y-4">
                          <div className="rounded-xl border border-teal-100 bg-teal-50/50 px-4 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h3 className="text-sm font-black text-teal-950">
                                المعيار {standard.code}: {standard.title}
                              </h3>
                              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                                {stdIndicators.length} مؤشر
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-6 text-slate-600">
                              {standard.description}
                            </p>
                          </div>

                          {stdIndicators.map(indicator => {
                            const current = assessments[indicator.key] ?? {
                              indicatorKey: indicator.key,
                              level: null,
                              rationale: "",
                              evidenceAssetIds: [],
                            };
                            const needsRationale =
                              current.level !== null && current.rationale.trim().length < 5;
                            const isGap = current.level === 1 || current.level === 2;

                            return (
                              <article
                                key={indicator.key}
                                className="rounded-2xl border border-slate-200 bg-slate-50/40 p-4 sm:p-5"
                              >
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div className="min-w-0 max-w-3xl flex-1">
                                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                                      <span className="rounded-lg bg-teal-700 px-2.5 py-0.5 text-xs font-bold text-white">
                                        مؤشر {indicator.code}
                                      </span>
                                      {indicator.applicableTo === "private_only" && (
                                        <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-900">
                                          خاص بالأهلية والعالمية
                                        </span>
                                      )}
                                      <h4 className="text-sm font-bold leading-6 text-slate-950 sm:text-base [overflow-wrap:anywhere]">
                                        {indicator.title}
                                      </h4>
                                    </div>
                                    <p className="mt-1.5 text-xs leading-6 text-slate-600">
                                      {indicator.description}
                                    </p>
                                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                      <span className="text-[11px] font-bold text-slate-600">
                                        أدوات جمع الشواهد المقترحة
                                      </span>
                                      {indicator.measurementTools.map(tool => (
                                        <span
                                          key={tool}
                                          className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                                        >
                                          {tool}
                                        </span>
                                      ))}
                                    </div>
                                    <p className="mt-1.5 text-[11px] leading-5 text-teal-800">
                                      <strong>أمثلة الشواهد الداعمة:</strong>{" "}
                                      {indicator.suggestedEvidenceHint}
                                    </p>
                                  </div>
                                  {current.level && (
                                    <span
                                      className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold ${levelBadgeClasses[current.level]}`}
                                    >
                                      {
                                        SELF_EVALUATION_LEVELS.find(l => l.level === current.level)
                                          ?.label
                                      }{" "}
                                      ({current.level}/4)
                                    </span>
                                  )}
                                </div>

                                {/* Maturity Level Buttons */}
                                <div className="mt-4">
                                  <p className="text-xs font-bold text-slate-700">
                                    مستوى التحقق الفعلي:
                                  </p>
                                  <div className="mt-2 grid gap-2 sm:grid-cols-4">
                                    {SELF_EVALUATION_LEVELS.map(lvl => {
                                      const selected = current.level === lvl.level;
                                      return (
                                        <button
                                          key={lvl.level}
                                          type="button"
                                          disabled={!canEditActiveDomain}
                                          onClick={() =>
                                            updateAssessment(indicator.key, {
                                              level: selected ? null : lvl.level,
                                            })
                                          }
                                          className={`min-h-11 rounded-xl border p-2.5 text-right text-xs transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                            selected
                                              ? `${levelBadgeClasses[lvl.level]} font-bold shadow-sm`
                                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                                          }`}
                                        >
                                          <div className="flex items-center justify-between">
                                            <span className="font-bold">{lvl.label}</span>
                                            <span>{lvl.level}/4</span>
                                          </div>
                                          <p className="mt-1 line-clamp-2 text-[11px] opacity-85">
                                            {lvl.description}
                                          </p>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/* Mandatory Rationale */}
                                <div className="mt-4">
                                  <label className="block text-xs font-bold text-slate-700">
                                    مبررات التقدير الواقعية (إلزامي عند اختيار مستوى تحقيق — لا يُقبل التقييم بلا تعليل)
                                    <textarea
                                      rows={2}
                                      disabled={!canEditActiveDomain}
                                      value={current.rationale}
                                      onChange={e =>
                                        updateAssessment(indicator.key, {
                                          rationale: e.target.value,
                                        })
                                      }
                                      placeholder="اشرح الوقائع الفعلية ومؤشرات القياس التي استند إليها هذا التقدير..."
                                      className={`mt-1.5 w-full rounded-xl border bg-white px-3 py-2 text-sm font-normal disabled:bg-slate-50 disabled:text-slate-600 ${
                                        needsRationale ? "border-red-400" : "border-slate-200"
                                      }`}
                                    />
                                  </label>
                                  {needsRationale && (
                                    <p className="mt-1 text-xs font-semibold text-red-700">
                                      أدخل مبررًا واضحًا (5 أحرف على الأقل) لحفظ تقييم هذا المؤشر.
                                    </p>
                                  )}
                                </div>

                                {/* Evidence Linking & Quick Improvement Action */}
                                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3">
                                  <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                                    <select
                                      aria-label={`ربط شاهد بالمؤشر ${indicator.code}`}
                                      disabled={!canEditActiveDomain}
                                      value=""
                                      onChange={e => {
                                        const assetId = Number(e.target.value);
                                        if (!assetId || current.evidenceAssetIds.includes(assetId))
                                          return;
                                        updateAssessment(indicator.key, {
                                          evidenceAssetIds: [
                                            ...current.evidenceAssetIds,
                                            assetId,
                                          ],
                                        });
                                      }}
                                      className="min-h-10 w-full max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 disabled:opacity-50 sm:w-auto"
                                    >
                                      <option value="">
                                        + إرفاق شاهد من المكتبة ({scopedAssets.length})
                                      </option>
                                      {scopedAssets
                                        .filter(
                                          asset => !current.evidenceAssetIds.includes(asset.id),
                                        )
                                        .map(asset => (
                                          <option key={asset.id} value={asset.id}>
                                            {asset.title} ({asset.kind})
                                          </option>
                                        ))}
                                    </select>
                                    {current.evidenceAssetIds.map(assetId => {
                                      const asset = scopedAssets.find(a => a.id === assetId);
                                      return (
                                        <span
                                          key={assetId}
                                          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-900"
                                        >
                                          <CheckCircle2 className="h-3 w-3 shrink-0 text-teal-700" />
                                          <span className="truncate">
                                            {asset?.title ?? `شاهد #${assetId}`}
                                          </span>
                                          {canEditActiveDomain && (
                                            <button
                                              type="button"
                                              aria-label={`إزالة الشاهد ${asset?.title ?? assetId}`}
                                              onClick={() =>
                                                updateAssessment(indicator.key, {
                                                  evidenceAssetIds:
                                                    current.evidenceAssetIds.filter(
                                                      id => id !== assetId,
                                                    ),
                                                })
                                              }
                                              className="mr-1 shrink-0 text-teal-700 hover:text-red-700"
                                            >
                                              ×
                                            </button>
                                          )}
                                        </span>
                                      );
                                    })}
                                  </div>

                                  <button
                                    type="button"
                                    disabled={!canEditActiveDomain}
                                    onClick={() => addImprovementAction(indicator.key)}
                                    className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${
                                      isGap
                                        ? "border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
                                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                    }`}
                                  >
                                    <Sparkles className="h-3.5 w-3.5" />
                                    + إضافة إجراء لخطة التحسين
                                  </button>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Executive Summary & Improvement Plan */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-teal-700">من التشخيص إلى التنفيذ</p>
                    <h2 className="mt-1 text-lg font-bold text-slate-950">
                      إجراءات خطة التحسين
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      اربط الإجراء بمؤشره ثم افتح مسودة تقرير لتوثيق ما نُفّذ.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canEditActiveDomain || domainIndicators.length === 0}
                    onClick={() => addImprovementAction(domainIndicators[0]!.key)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-50 print:hidden"
                  >
                    <Plus className="h-4 w-4" />
                    إضافة مبادرة أو إجراء تحسين
                  </button>
                </div>

                <label className="mt-4 block text-xs font-bold text-slate-700">
                  الملخص التنفيذي وأولويات التحسين للعام
                  <textarea
                    rows={3}
                    disabled={!canEditAllDomains}
                    value={executiveSummary}
                    onChange={e => {
                      setDirty(true);
                      setSaveNotice("");
                      setExecutiveSummary(e.target.value);
                    }}
                    placeholder="لخّص أبرز نقاط القوة وأولويات التحسين المستخلصة من التقييم الذاتي..."
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2.5 text-sm font-normal disabled:opacity-60"
                  />
                </label>

                {actions.length === 0 ? (
                  <div className="mt-5 rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-600">
                    لا توجد إجراءات تحسين مسجلة بعد. اضغط «+ إضافة إجراء لخطة التحسين» تحت أي مؤشر لإضافته.
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    {actions.map(item => {
                      const linkedWork = item.linkedWorkItemId
                        ? linkedWorkMap.get(item.linkedWorkItemId)
                        : undefined;
                      const choices = applicableIndicators.some(
                        ind => ind.key === item.indicatorKey,
                      )
                        ? applicableIndicators
                        : SELF_EVALUATION_INDICATORS;
                      const indicatorChoices = canEditAllDomains ? choices : choices.filter(ind => ind.domainKey === editableDomain || ind.key === item.indicatorKey);
                      const canEditAction = canEdit && (canEditAllDomains || choices.some(ind => ind.key === item.indicatorKey && ind.domainKey === editableDomain));

                      return (
                        <div
                          key={item.id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4"
                        >
                          <div className="grid gap-3 sm:grid-cols-3">
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              المؤشر المرتبط
                              <select
                                disabled={!canEditAction}
                                value={item.indicatorKey}
                                onChange={e => updateAction(item.id, { indicatorKey: e.target.value })}
                                className="mt-1 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal disabled:opacity-60"
                              >
                                {indicatorChoices.map(ind => (
                                  <option key={ind.key} value={ind.key}>
                                    {ind.code} — {ind.title}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              المسؤول عن التنفيذ
                              <input
                                disabled={!canEditAction}
                                value={item.ownerName}
                                onChange={e => updateAction(item.id, { ownerName: e.target.value })}
                                placeholder="مثال: وكيل الشؤون التعليمية / لجنة التميز"
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                            <div className="grid min-w-0 grid-cols-2 gap-2">
                              <label className="min-w-0 text-xs font-bold text-slate-700">
                                تاريخ الاستحقاق
                                <input
                                  type="date"
                                  disabled={!canEditAction}
                                  value={item.dueDate}
                                  onChange={e => updateAction(item.id, { dueDate: e.target.value })}
                                  className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                                />
                              </label>
                              <label className="min-w-0 text-xs font-bold text-slate-700">
                                الحالة
                                <select
                                  disabled={!canEditAction || item.status === "closed"}
                                  value={item.status}
                                  onChange={e =>
                                    updateAction(item.id, {
                                      status: e.target.value as ImprovementActionStatus,
                                    })
                                  }
                                  className="mt-1 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                                >
                                  {(Object.keys(actionStatusLabels) as ImprovementActionStatus[])
                                    .filter(st => st !== "closed" || item.status === "closed")
                                    .map(st => (
                                      <option key={st} value={st}>
                                        {actionStatusLabels[st]}
                                      </option>
                                    ))}
                                </select>
                              </label>
                            </div>
                          </div>

                          <div className="mt-3 grid gap-3 sm:grid-cols-5">
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              حساب المسؤول (للتحقق من الاعتماد)
                              <select
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.ownerUserId ?? ""}
                                onChange={e => {
                                  const nextUserId = e.target.value ? Number(e.target.value) : null;
                                  const matched = schoolMembers.find(m => m.userId === nextUserId);
                                  updateAction(item.id, {
                                    ownerUserId: nextUserId,
                                    ownerName: item.ownerName || matched?.name || "",
                                  });
                                }}
                                className="mt-1 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              >
                                <option value="">غير محدد</option>
                                {schoolMembers.map(member => (
                                  <option key={member.userId} value={member.userId}>
                                    {member.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {cycleQuery.data.work.ownerType === "organization" && schoolAssignments.length > 0 && (
                              <label className="min-w-0 text-xs font-bold text-slate-700 sm:col-span-5">
                                التكليف المدرسي المرتبط (اختياري)
                                <select
                                  aria-label="التكليف المدرسي المرتبط بالإجراء"
                                  disabled={!canEditAction || item.status === "closed"}
                                  value={item.assignmentId ?? ""}
                                  onChange={e =>
                                    updateAction(item.id, {
                                      assignmentId: e.target.value ? Number(e.target.value) : null,
                                    })
                                  }
                                  className="mt-1 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                                >
                                  <option value="">دون ربط بتكليف مدرسي محدد</option>
                                  {schoolAssignments.map(assign => (
                                    <option key={assign.id} value={assign.id}>
                                      {assign.title || assign.rolePackId}
                                      {assign.assigneeName ? ` — ${assign.assigneeName}` : ""}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              وحدة القياس
                              <input
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.unit ?? ""}
                                onChange={e => updateAction(item.id, { unit: e.target.value })}
                                placeholder="مثال: ٪ أو درجة"
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              القياس القبلي
                              <input
                                type="number"
                                step="any"
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.baseline ?? ""}
                                onChange={e =>
                                  updateAction(item.id, {
                                    baseline: e.target.value === "" ? null : Number(e.target.value),
                                  })
                                }
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              المستهدف
                              <input
                                type="number"
                                step="any"
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.target ?? ""}
                                onChange={e =>
                                  updateAction(item.id, {
                                    target: e.target.value === "" ? null : Number(e.target.value),
                                  })
                                }
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              القياس البعدي
                              <input
                                type="number"
                                step="any"
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.postMeasure ?? ""}
                                onChange={e =>
                                  updateAction(item.id, {
                                    postMeasure: e.target.value === "" ? null : Number(e.target.value),
                                  })
                                }
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                          </div>

                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              شاهد تنفيذ الإجراء
                              <select
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.executionProofAssetId ?? ""}
                                onChange={e =>
                                  updateAction(item.id, {
                                    executionProofAssetId: e.target.value ? Number(e.target.value) : null,
                                  })
                                }
                                className="mt-1 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              >
                                <option value="">اختر شاهد التنفيذ</option>
                                {scopedAssets.map(asset => (
                                  <option key={asset.id} value={asset.id}>
                                    {asset.title}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              شاهد القياس البعدي
                              <select
                                disabled={!canEditAction || item.status === "closed"}
                                value={item.postMeasureEvidenceAssetId ?? ""}
                                onChange={e =>
                                  updateAction(item.id, {
                                    postMeasureEvidenceAssetId: e.target.value ? Number(e.target.value) : null,
                                  })
                                }
                                className="mt-1 w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-normal disabled:opacity-60"
                              >
                                <option value="">اختر شاهد القياس البعدي</option>
                                {scopedAssets.map(asset => (
                                  <option key={asset.id} value={asset.id}>
                                    {asset.title}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>

                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              هدف التحسين (مطلوب)
                              <input
                                required
                                disabled={!canEditAction}
                                value={item.goal}
                                onChange={e => updateAction(item.id, { goal: e.target.value })}
                                placeholder="الهدف القابل للقياس..."
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                            <label className="min-w-0 text-xs font-bold text-slate-700">
                              الخطوات الإجرائية ومؤشر الإنجاز (مطلوب)
                              <input
                                required
                                disabled={!canEditAction}
                                value={item.action}
                                onChange={e => updateAction(item.id, { action: e.target.value })}
                                placeholder="البرنامج أو المبادرة أو الإجراء التطبيقي..."
                                className="mt-1 w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal disabled:opacity-60"
                              />
                            </label>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-3 print:hidden">
                            {item.linkedWorkItemId ? (
                              <button
                                type="button"
                                onClick={() => navigate(`/work/${item.linkedWorkItemId}/report`)}
                                className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                              >
                                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">
                                  فتح تقرير التنفيذ المرتبط:{" "}
                                  {linkedWork?.title ?? `#${item.linkedWorkItemId}`}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={
                                  !canEditAction ||
                                  dirty ||
                                  createActionReportMutation.isPending ||
                                  !selectedCycleId
                                }
                                onClick={() =>
                                  selectedCycleId &&
                                  createActionReportMutation.mutate({
                                    workItemId: selectedCycleId,
                                    expectedRevision: revision,
                                    actionId: item.id,
                                  })
                                }
                                title={
                                  dirty
                                    ? "احفظ التقييم وخطة التحسين أولًا قبل إنشاء تقرير التنفيذ"
                                    : undefined
                                }
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-200 bg-white px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                              >
                                <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
                                {dirty
                                  ? "احفظ الخطة أولًا لإنشاء تقرير تنفيذ"
                                  : "إنشاء تقرير تنفيذ مرتبط في أعمالي"}
                              </button>
                            )}

                            {item.status === "closed" ? (
                              <span className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900">
                                مغلق ومعتمد ({item.closureApproval?.approvedByName ?? "مراجع"})
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={
                                  !canEdit ||
                                  dirty ||
                                  approveActionClosureMutation.isPending ||
                                  !selectedCycleId
                                }
                                onClick={() =>
                                  selectedCycleId &&
                                  approveActionClosureMutation.mutate({
                                    workItemId: selectedCycleId,
                                    expectedRevision: revision,
                                    actionId: item.id,
                                  })
                                }
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                اعتماد إغلاق الإجراء
                              </button>
                            )}

                            {canEditAction && (
                              <button
                                type="button"
                                onClick={() => removeAction(item.id)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                حذف الإجراء
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {createActionReportMutation.error && (
                  <p role="alert" className="mt-3 text-xs font-bold text-red-700">
                    {createActionReportMutation.error.message}
                  </p>
                )}
                {approveActionClosureMutation.error && (
                  <p role="alert" className="mt-3 text-xs font-bold text-red-700">
                    {approveActionClosureMutation.error.message}
                  </p>
                )}

                <div className="mt-5 flex justify-end border-t border-slate-100 pt-4 print:hidden">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={!canEdit || !dirty || conflictState || saveCycleMutation.isPending}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
                  >
                    {saveCycleMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    حفظ التغييرات
                  </button>
                </div>
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

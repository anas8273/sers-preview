/**
 * usePortfolio - Hook لإدارة ملف الإنجاز عبر tRPC API
 * A38: يعزل معرّف ملف الإنجاز وحالة الحفظ التلقائي حسب سياق الدور/السنة/المدرسة/التكليف
 * حتى لا يكتب التبديل فوق ملف إنجاز دور أو عام دراسي سابق.
 */
import { useState, useCallback, useRef, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export interface PortfolioContext {
  scope?: "personal" | "organization";
  organizationId?: number | null;
  academicYearId?: number | string | null;
  jobId?: string | null;
  assignmentId?: number | null;
}

export interface PortfolioSaveInput {
  jobId: string;
  jobTitle: string;
  personalInfo: Record<string, string>;
  criteriaData: Record<string, any>;
  customCriteria?: any[];
  themeId?: string;
  completionPercentage?: number;
}

export interface PortfolioBindingSnapshot {
  id: number | null;
  contextKey: string | null;
}

interface PortfolioState {
  id: number | null;
  contextKey: string;
  saving: boolean;
  loading: boolean;
  lastSaved: Date | null;
  isDirty: boolean;
}

export const PORTFOLIO_LEGACY_UPLOAD_REDIRECT_AR =
  "تم إيقاف الرفع القديم غير المترابط. ارفع ملف الشاهد عبر «مكتبة الشواهد» (/evidence) ليُفحص ويُحفظ بشكل دائم ثم اربطه بملف الإنجاز.";

/**
 * A38: Builds a canonical context key from explicit hook context OR save payload identity.
 */
export function buildPortfolioContextKey(context?: PortfolioContext): string {
  const scope = context?.scope ?? "personal";
  const org = context?.organizationId ?? "none";
  const year = context?.academicYearId != null && String(context.academicYearId).trim()
    ? String(context.academicYearId).trim()
    : "none";
  const job = context?.jobId?.trim() || "none";
  const assignment = context?.assignmentId ?? "none";
  return `${scope}|org:${org}|yr:${year}|job:${job}|asg:${assignment}`;
}

/**
 * A38: Pure decision helper determining whether saving `payload` should UPDATE `bound.id`
 * or CREATE a brand-new portfolio because the role/year/school/assignment context changed.
 */
export function resolvePortfolioSaveOperation(
  bound: PortfolioBindingSnapshot,
  payload: Pick<PortfolioSaveInput, "jobId" | "personalInfo">,
  hookContext?: PortfolioContext,
): { action: "update" | "create"; targetId: number | null; nextContextKey: string; contextChanged: boolean } {
  const effectiveContext: PortfolioContext = {
    scope: hookContext?.scope ?? (payload.personalInfo?.organizationId ? "organization" : "personal"),
    organizationId:
      hookContext?.organizationId ??
      (payload.personalInfo?.organizationId ? Number(payload.personalInfo.organizationId) || null : null),
    academicYearId: hookContext?.academicYearId ?? (payload.personalInfo?.year?.trim() || null),
    jobId: payload.jobId?.trim() || hookContext?.jobId || null,
    assignmentId:
      hookContext?.assignmentId ??
      (payload.personalInfo?.assignmentId ? Number(payload.personalInfo.assignmentId) || null : null),
  };
  const nextContextKey = buildPortfolioContextKey(effectiveContext);

  if (bound.id !== null && bound.contextKey === nextContextKey) {
    return {
      action: "update",
      targetId: bound.id,
      nextContextKey,
      contextChanged: false,
    };
  }

  return {
    action: "create",
    targetId: null,
    nextContextKey,
    contextChanged: bound.id !== null && bound.contextKey !== nextContextKey,
  };
}

export function usePortfolio(
  isAuthenticated: boolean = false,
  context?: PortfolioContext,
) {
  const activeContextKey = buildPortfolioContextKey(context);
  const [state, setState] = useState<PortfolioState>({
    id: null,
    contextKey: activeContextKey,
    saving: false,
    loading: false,
    lastSaved: null,
    isDirty: false,
  });

  const utils = trpc.useUtils();
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boundRef = useRef<PortfolioBindingSnapshot>({ id: null, contextKey: null });
  const activeContextRef = useRef<string>(activeContextKey);
  const contextObjRef = useRef<PortfolioContext | undefined>(context);

  contextObjRef.current = context;

  // A38: Switching role/year/school/assignment immediately cancels pending autosave & detaches previous portfolio ID
  useEffect(() => {
    if (activeContextRef.current !== activeContextKey) {
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current);
        autoSaveTimer.current = null;
      }
      activeContextRef.current = activeContextKey;
      boundRef.current = { id: null, contextKey: null };
      setState(prev => ({
        ...prev,
        id: null,
        contextKey: activeContextKey,
        isDirty: false,
      }));
    }
  }, [activeContextKey]);

  // Queries - فقط عندما يكون المستخدم مسجل دخول
  const portfolioList = trpc.portfolio.list.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
    enabled: isAuthenticated,
  });

  // Mutations
  const createMutation = trpc.portfolio.create.useMutation({
    onError: () => {
      setState(prev => ({ ...prev, saving: false }));
    },
  });

  const updateMutation = trpc.portfolio.update.useMutation({
    onError: () => {
      setState(prev => ({ ...prev, saving: false }));
    },
  });

  const deleteMutation = trpc.portfolio.delete.useMutation({
    onSuccess: () => {
      boundRef.current = { id: null, contextKey: null };
      setState(prev => ({ ...prev, id: null, isDirty: false }));
      utils.portfolio.list.invalidate();
    },
  });

  const submitMutation = trpc.portfolio.submit.useMutation({
    onSuccess: () => {
      toast.success("تم تقديم ملف الإنجاز للمراجعة");
      utils.portfolio.list.invalidate();
    },
  });

  // Save portfolio - returns the portfolio id on success, or null on failure
  const savePortfolio = useCallback(async (data: PortfolioSaveInput): Promise<number | null> => {
    const expectedHookKey = activeContextRef.current;
    const op = resolvePortfolioSaveOperation(boundRef.current, data, contextObjRef.current);

    setState(prev => ({ ...prev, saving: true }));
    try {
      if (op.action === "update" && op.targetId !== null) {
        await updateMutation.mutateAsync({
          id: op.targetId,
          criteriaData: data.criteriaData,
          customCriteria: data.customCriteria,
          personalInfo: data.personalInfo,
          themeId: data.themeId,
          completionPercentage: data.completionPercentage,
        });
        if (activeContextRef.current === expectedHookKey) {
          boundRef.current = { id: op.targetId, contextKey: op.nextContextKey };
          setState(prev => ({
            ...prev,
            id: op.targetId,
            contextKey: op.nextContextKey,
            saving: false,
            lastSaved: new Date(),
            isDirty: false,
          }));
        }
        return op.targetId;
      } else {
        const result = await createMutation.mutateAsync({
          jobId: data.jobId,
          jobTitle: data.jobTitle,
          personalInfo: data.personalInfo,
          criteriaData: data.criteriaData,
          customCriteria: data.customCriteria,
          themeId: data.themeId,
          completionPercentage: data.completionPercentage,
        });
        if (activeContextRef.current === expectedHookKey) {
          boundRef.current = { id: result.id, contextKey: op.nextContextKey };
          setState(prev => ({
            ...prev,
            id: result.id,
            contextKey: op.nextContextKey,
            saving: false,
            lastSaved: new Date(),
            isDirty: false,
          }));
        }
        utils.portfolio.list.invalidate();
        return result.id;
      }
    } catch {
      setState(prev => ({ ...prev, saving: false }));
      toast.error("فشل حفظ البيانات");
      return null;
    }
  }, [createMutation, updateMutation, utils.portfolio.list]);

  // Auto-save (debounced & bound to active context)
  const scheduleAutoSave = useCallback((data: PortfolioSaveInput) => {
    const scheduledForContext = activeContextRef.current;
    setState(prev => ({ ...prev, isDirty: true }));
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      if (activeContextRef.current !== scheduledForContext) return;
      void savePortfolio(data);
    }, 5000);
  }, [savePortfolio]);

  // A07 / P1: Removed obsolete legacy file-upload mutation; guide user to durable PrivateEvidenceUpload (`/evidence`).
  const uploadFile = useCallback(async (
    _file: File,
    _portfolioId?: number,
    _criterionId?: string,
    _subEvidenceId?: string,
  ): Promise<{ id: number; url: string; fileKey: string }> => {
    toast.error(PORTFOLIO_LEGACY_UPLOAD_REDIRECT_AR, {
      action: { label: "مكتبة الشواهد", onClick: () => { window.location.href = "/evidence"; } },
    });
    throw new Error(PORTFOLIO_LEGACY_UPLOAD_REDIRECT_AR);
  }, []);

  // Load existing portfolio and bind its explicit context snapshot
  const loadPortfolio = useCallback((portfolioId: number, loadedContext?: PortfolioContext) => {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = null;
    }
    const key = loadedContext ? buildPortfolioContextKey(loadedContext) : activeContextRef.current;
    boundRef.current = { id: portfolioId, contextKey: key };
    setState(prev => ({ ...prev, id: portfolioId, contextKey: key, loading: false, isDirty: false }));
  }, []);

  // Explicitly reset active portfolio binding (e.g., before creating a new role/year portfolio)
  const resetPortfolioBinding = useCallback(() => {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = null;
    }
    boundRef.current = { id: null, contextKey: null };
    setState(prev => ({ ...prev, id: null, isDirty: false }));
  }, []);

  // Submit for review
  const submitForReview = useCallback(async () => {
    if (!state.id) return;
    await submitMutation.mutateAsync({ id: state.id });
  }, [state.id, submitMutation]);

  // Cleanup
  useEffect(() => {
    return () => {
      if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    };
  }, []);

  return {
    ...state,
    portfolioList: portfolioList.data ?? [],
    portfolioListLoading: portfolioList.isLoading,
    savePortfolio,
    scheduleAutoSave,
    uploadFile,
    loadPortfolio,
    resetPortfolioBinding,
    submitForReview,
    deletePortfolio: deleteMutation.mutateAsync,
    isUploading: false,
  };
}

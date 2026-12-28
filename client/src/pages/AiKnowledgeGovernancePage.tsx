/**
 * SERS v8.1-S10b — Drive RAG 4 Knowledge Stores, Local PDPL Redaction & Face-Blur,
 * Governance Policies (`S-04` AI Opt-Out + `S-05` Vacation Mode),
 * Full Tenant Export (`S-06`), & Owner-Only Crypto-Shredding (`S-03`) (`/support/ai-knowledge`)
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Building2, Database, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { RAG_STORE_KINDS_4 } from "@shared/launch-commerce-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  AiKnowledgeGovernanceView,
  type AiKnowledgeTabId,
} from "@/components/launch-commerce/AiKnowledgeGovernanceView";
import {
  RAG_STORE_METADATA_MAP,
  extractCommerceErrorMessage,
  triggerCommerceDownload,
} from "@/components/launch-commerce/launch-commerce-formatters";
import type {
  CryptoShredEventView,
  GovernancePoliciesView,
  PortabilityExportSummaryView,
  RagDocumentRowView,
  RagQueryResultView,
  RagStoreKind,
  RagStoreSummaryView,
  RedactionPreviewResultView,
} from "@/components/launch-commerce/launch-commerce-ui-types";

export default function AiKnowledgeGovernancePage() {
  const [activeTab, setActiveTab] = useState<AiKnowledgeTabId>("rag-stores");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [activeStoreKind, setActiveStoreKind] = useState<RagStoreKind>("moe_regulations_1448");
  const [deletingDocId, setDeletingDocId] = useState<number | null>(null);
  const [exportingFormat, setExportingFormat] = useState<"json" | "csv" | null>(null);
  const [queryResult, setQueryResult] = useState<RagQueryResultView | null>(null);
  const [redactionPreview, setRedactionPreview] = useState<RedactionPreviewResultView | null>(null);
  const [lastExportSummary, setLastExportSummary] = useState<PortabilityExportSummaryView | null>(
    null,
  );

  useEffect(() => {
    document.title = "مركز المعرفة الذكية (Drive RAG) وحوكمة PDPL | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId ?? orgs[0]?.id;
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "مساحتي";

  const storesQuery = trpc.ragKnowledge.listStores.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { retry: false, refetchOnWindowFocus: false },
  );

  const docsQuery = trpc.ragKnowledge.listDocuments.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { retry: false, refetchOnWindowFocus: false },
  );

  const policiesQuery = trpc.enterpriseOps.getGovernancePolicies.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { retry: false, refetchOnWindowFocus: false },
  );

  const canViewShredEvents = Boolean(activeOrgId && policiesQuery.data?.canEditOrgPolicy);
  const shredEventsQuery = trpc.enterpriseOps.listCryptoShredEvents.useQuery(
    { organizationId: activeOrgId! },
    { enabled: canViewShredEvents, retry: false, refetchOnWindowFocus: false },
  );

  const ingestDocMut = trpc.ragKnowledge.ingestDocument.useMutation();
  const deleteDocMut = trpc.ragKnowledge.deleteDocument.useMutation();
  const queryRagMut = trpc.ragKnowledge.queryWithCitations.useMutation();
  const previewRedactionMut = trpc.ragKnowledge.previewRedactionAndFaceBlur.useMutation();
  const updatePoliciesMut = trpc.enterpriseOps.updateGovernancePolicies.useMutation();
  const exportBundleMut = trpc.enterpriseOps.exportTenantPortabilityBundle.useMutation();
  const executeShredMut = trpc.enterpriseOps.executeOrgCryptoShred.useMutation();

  const storesView: RagStoreSummaryView[] = useMemo(() => {
    if (storesQuery.data?.stores) {
      return storesQuery.data.stores.map((s) => ({
        kind: s.kind,
        titleAr: s.titleAr,
        descriptionAr: s.descriptionAr,
        scopeLabelAr: RAG_STORE_METADATA_MAP[s.kind]?.scopeLabelAr ?? s.code,
        documentCount: s.documentsCount,
      }));
    }
    return RAG_STORE_KINDS_4.map((kind) => ({
      kind,
      titleAr: RAG_STORE_METADATA_MAP[kind].titleAr,
      descriptionAr: RAG_STORE_METADATA_MAP[kind].descriptionAr,
      scopeLabelAr: RAG_STORE_METADATA_MAP[kind].scopeLabelAr,
      documentCount: 0,
    }));
  }, [storesQuery.data]);

  const documentsView: RagDocumentRowView[] = useMemo(() => {
    return (docsQuery.data?.documents ?? []).map((doc) => ({
      id: doc.id,
      storeKind: doc.storeKind,
      titleAr: doc.titleAr,
      sourceLabel: doc.sourceLabelAr,
      contentHash: doc.contentHashSha256,
      redactionsCount: doc.redactionStats?.totalRedactions ?? 0,
      faceBlurApplied: doc.faceBlurApplied,
      chunkCount: doc.chunkCount,
      createdAtIso:
        doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
    }));
  }, [docsQuery.data]);

  const policiesView: GovernancePoliciesView = useMemo(() => {
    const d = policiesQuery.data;
    const orgPol = d?.organizationPolicy;
    const userPol = d?.userPolicy;
    return {
      organizationId: activeOrgId ?? 0,
      aiProcessingOptOut: d?.effectiveAiOptOut ?? false,
      aiOptOutReasonAr: orgPol?.aiOptOutReasonAr ?? userPol?.aiOptOutReasonAr ?? "",
      vacationModeEnabled: orgPol?.vacationModeEnabled ?? false,
      vacationStartDateIso: orgPol?.vacationStartDateIso ?? "",
      vacationEndDateIso: orgPol?.vacationEndDateIso ?? "",
      vacationLabelAr: orgPol?.vacationLabelAr ?? "إجازة منتصف الفصل الدراسي",
      pauseNonCriticalReminders: orgPol?.pauseNonCriticalReminders ?? true,
      pauseSlaEscalations: orgPol?.pauseSlaEscalations ?? true,
      vacationCurrentlyActive: d?.vacationStatus?.mode === "active",
      vaultKeyVersion: orgPol?.vaultKeyVersion ?? 1,
      vaultShreddedAtIso: orgPol?.vaultShreddedAt ?? null,
    };
  }, [policiesQuery.data, activeOrgId]);

  const shredEventsView: CryptoShredEventView[] = useMemo(() => {
    return (shredEventsQuery.data?.events ?? []).map((ev) => ({
      id: ev.id,
      receiptCode: ev.receiptCode,
      previousKeyVersion: ev.previousKeyVersion,
      shreddedRowsCount: ev.shreddedRowsCount,
      affectedAliasIdsCount: ev.affectedAliasIdsCount,
      reasonAr: ev.reasonAr,
      destructionCertificateHash: ev.destructionCertificateHash,
      executedAtIso: ev.executedAt,
    }));
  }, [shredEventsQuery.data]);

  const isOrgOwner = Boolean(policiesQuery.data?.canExecuteCryptoShred);

  const handleIngestDocument = async (input: {
    storeKind: RagStoreKind;
    titleAr: string;
    sourceLabel: string;
    rawContent: string;
    faceBlurApplied: boolean;
  }) => {
    if (input.storeKind === "school_operational_templates" && !activeOrgId) {
      toast.error("يتطلب الرفع إلى مخزن المدرسة تحديد مدرسة نشطة أولًا.");
      return;
    }
    try {
      const res = await ingestDocMut.mutateAsync({
        storeKind: input.storeKind,
        organizationId: activeOrgId,
        titleAr: input.titleAr,
        sourceLabelAr: input.sourceLabel,
        rawText: input.rawContent,
        faceBlurApplied: input.faceBlurApplied,
      });
      toast.success(
        `تم تنقيح وفهرسة الوثيقة بنجاح (${res.chunkCount} مقطع · ${res.redactionStats.totalRedactions} تنقيح محلي).`,
      );
      await Promise.all([storesQuery.refetch(), docsQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  const handleDeleteDocument = async (documentId: number) => {
    setDeletingDocId(documentId);
    try {
      await deleteDocMut.mutateAsync({
        documentId,
        organizationId: activeOrgId,
      });
      toast.success("تم حذف الوثيقة من المخزن بنجاح.");
      await Promise.all([storesQuery.refetch(), docsQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    } finally {
      setDeletingDocId(null);
    }
  };

  const handleQueryRag = async (input: { query: string; storeKinds: RagStoreKind[] }) => {
    const filteredStores = activeOrgId
      ? input.storeKinds
      : input.storeKinds.filter((s) => s !== "school_operational_templates");

    try {
      const res = await queryRagMut.mutateAsync({
        query: input.query,
        stores: filteredStores.length > 0 ? filteredStores : ["moe_regulations_1448"],
        organizationId: activeOrgId,
      });
      setQueryResult({
        queryText: input.query,
        answerAr: res.answerAr,
        engineMode:
          res.executionMode === "ai_grounded_redacted" ? "ai_grounded" : "deterministic_local",
        egressClean: res.egressClean,
        aiOptOutActive: res.aiOptOutActive,
        citations: res.citations.map((c) => ({
          documentId: c.documentId,
          storeKind: c.storeKind,
          titleAr: c.documentTitleAr,
          sourceLabel: c.sourceLabelAr,
          snippetAr: c.excerptAr,
          score: c.relevanceScore,
        })),
      });
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  const handlePreviewRedaction = async (input: { rawText: string; simulateFaceBlur: boolean }) => {
    try {
      const res = await previewRedactionMut.mutateAsync({
        sampleText: input.rawText,
        runSyntheticFaceDemo: input.simulateFaceBlur,
      });
      const categoryCounts: Record<string, number> = {};
      const stats = res.textRedaction.stats;
      if (stats.nationalIds > 0) categoryCounts.national_id = stats.nationalIds;
      if (stats.saudiMobiles > 0) categoryCounts.saudi_mobile = stats.saudiMobiles;
      if (stats.ibans > 0) categoryCounts.saudi_iban = stats.ibans;
      if (stats.emails > 0) categoryCounts.email = stats.emails;
      if (stats.medicalDiagnoses > 0) categoryCounts.medical_diagnosis = stats.medicalDiagnoses;

      setRedactionPreview({
        redactedText: res.textRedaction.redactedText,
        redactionsCount: res.textRedaction.redactionsCount,
        categories: categoryCounts,
        egressClean: res.egressClean,
        faceBlurApplied: Boolean(res.faceBlurSummary),
        blurredFacesCount: res.faceBlurSummary?.regionsBlurred ?? 0,
      });
      toast.success("اكتمل فحص التنقيح المحلي وطمس الوجوه بنجاح (0 مكالمات خارجية).");
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  const handleUpdatePolicies = async (input: {
    aiProcessingOptOut: boolean;
    aiOptOutReasonAr?: string;
    vacationModeEnabled: boolean;
    vacationStartDateIso?: string;
    vacationEndDateIso?: string;
    vacationLabelAr?: string;
    pauseNonCriticalReminders: boolean;
    pauseSlaEscalations: boolean;
  }) => {
    try {
      const scopeType = activeOrgId && policiesQuery.data?.canEditOrgPolicy ? "organization" : "user";
      await updatePoliciesMut.mutateAsync({
        scopeType,
        organizationId: scopeType === "organization" ? activeOrgId : undefined,
        aiProcessingOptOut: input.aiProcessingOptOut,
        aiOptOutReasonAr: input.aiOptOutReasonAr ?? null,
        ...(scopeType === "organization"
          ? {
              vacationModeEnabled: input.vacationModeEnabled,
              vacationStartDateIso: input.vacationStartDateIso ?? null,
              vacationEndDateIso: input.vacationEndDateIso ?? null,
              vacationLabelAr: input.vacationLabelAr ?? null,
              pauseNonCriticalReminders: input.pauseNonCriticalReminders,
              pauseSlaEscalations: input.pauseSlaEscalations,
            }
          : {}),
      });
      toast.success("تم حفظ سياسات الحوكمة ووضع الإجازة بنجاح.");
      await Promise.all([policiesQuery.refetch(), storesQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  const handleExportTenantBundle = async (format: "json" | "csv") => {
    if (!activeOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا لتصدير حزمة بياناتها.");
      return;
    }
    setExportingFormat(format);
    try {
      const res = await exportBundleMut.mutateAsync({
        organizationId: activeOrgId,
        format,
      });
      triggerCommerceDownload(res.base64, res.filename, res.mimeType, true);
      setLastExportSummary({
        format: res.format,
        filename: res.filename,
        checksumSha256: res.sha256,
        totalRecords: res.totalRows,
        exportedAtIso: res.generatedAt,
      });
      toast.success(`تم تجهيز وتنزيل حزمة قابلية النقل (${format.toUpperCase()}) بنجاح.`);
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    } finally {
      setExportingFormat(null);
    }
  };

  const handleExecuteCryptoShred = async (input: {
    confirmationPhrase: string;
    reasonAr: string;
  }) => {
    if (!activeOrgId) return;
    try {
      const res = await executeShredMut.mutateAsync({
        organizationId: activeOrgId,
        confirmPhrase: input.confirmationPhrase,
        reasonAr: input.reasonAr,
      });
      toast.success(res.certificateSummaryAr);
      await Promise.all([policiesQuery.refetch(), shredEventsQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="ai-knowledge-governance-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#063330] via-[#0B4F4A] to-[#0D5C46] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  Drive RAG (4 مخازن) · التنقيح المحلي PDPL
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  S-03 Crypto-Shredding · S-04 Opt-Out · S-05 الإجازة · S-06 التصدير
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مركز المعرفة الذكية وحوكمة PDPL — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                ابحث في مخازن المعرفة الأربعة باستشهادات موثّقة، واختبر التنقيح المحلي وطمس الوجوه قبل أي استدعاء AI، واضبط سياسات الإجازة و AI Opt-Out والتصدير والإتلاف التشفيري.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="اختيار المدرسة لمركز المعرفة والحوكمة"
                    value={activeOrgId ?? ""}
                    onChange={(e) => setSelectedOrgId(Number(e.target.value) || undefined)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    {orgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        </header>

        <AiKnowledgeGovernanceView
          activeTab={activeTab}
          onTabChange={setActiveTab}
          numeralMode={numeralMode}
          isOrgOwner={isOrgOwner}
          stores={storesView}
          documents={documentsView}
          activeStoreKind={activeStoreKind}
          onActiveStoreKindChange={setActiveStoreKind}
          queryResult={queryResult}
          redactionPreview={redactionPreview}
          policies={policiesView}
          shredEvents={shredEventsView}
          lastExportSummary={lastExportSummary}
          isIngestingDoc={ingestDocMut.isPending}
          deletingDocId={deletingDocId}
          isQueryingRag={queryRagMut.isPending}
          isPreviewingRedaction={previewRedactionMut.isPending}
          isSavingPolicies={updatePoliciesMut.isPending}
          exportingFormat={exportingFormat}
          isExecutingShred={executeShredMut.isPending}
          onIngestDocument={handleIngestDocument}
          onDeleteDocument={handleDeleteDocument}
          onQueryRag={handleQueryRag}
          onPreviewRedaction={handlePreviewRedaction}
          onUpdatePolicies={handleUpdatePolicies}
          onExportTenantBundle={handleExportTenantBundle}
          onExecuteCryptoShred={handleExecuteCryptoShred}
        />
      </div>
    </main>
  );
}

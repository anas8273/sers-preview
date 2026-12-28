/**
 * SERS v8.1-S10b — Pure SSR-Safe AI Knowledge & PDPL Governance View (`/support/ai-knowledge`)
 *
 * 4 Keyboard-Accessible Tabs (Modern Web Guidance `tabs` & `dialog` patterns):
 * 1. مخازن المعرفة الذكية (Drive RAG — 4 مخازن) + grounded citation search
 * 2. فحص التنقيح المحلي وطمس الوجوه (`PDPL`) — live redaction preview before AI egress
 * 3. سياسات الحوكمة (`S-04` AI Opt-Out + `S-05` وضع الإجازة المدرسية)
 * 4. التصدير الكامل والإتلاف التشفيري (`S-06` CSV / JSON + `S-03` Crypto-Shredding modal)
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  BookOpen,
  CalendarOff,
  CheckCircle2,
  Database,
  Download,
  EyeOff,
  FileSearch,
  Flame,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CRYPTO_SHRED_CONFIRM_PHRASE_AR,
  RAG_STORE_METADATA_MAP,
  REDACTION_CATEGORY_LABELS_AR,
  formatCommerceCount,
  formatCommerceNumber,
  formatCommerceText,
} from "./launch-commerce-formatters";
import type {
  CryptoShredEventView,
  GovernancePoliciesView,
  PortabilityExportSummaryView,
  RagDocumentRowView,
  RagQueryResultView,
  RagStoreKind,
  RagStoreSummaryView,
  RedactionPreviewResultView,
} from "./launch-commerce-ui-types";

export type AiKnowledgeTabId =
  | "rag-stores"
  | "pdpl-redaction"
  | "governance-policies"
  | "portability-shred";

const TABS: readonly {
  id: AiKnowledgeTabId;
  labelAr: string;
  shortLabelAr: string;
  Icon: typeof Database;
}[] = [
  {
    id: "rag-stores",
    labelAr: "مخازن المعرفة الذكية (4 مخازن)",
    shortLabelAr: "مخازن المعرفة",
    Icon: Database,
  },
  {
    id: "pdpl-redaction",
    labelAr: "التنقيح المحلي وطمس الوجوه (PDPL)",
    shortLabelAr: "التنقيح وطمس الوجوه",
    Icon: EyeOff,
  },
  {
    id: "governance-policies",
    labelAr: "سياسات الحوكمة (AI Opt-Out + الإجازة)",
    shortLabelAr: "سياسات الحوكمة",
    Icon: ShieldCheck,
  },
  {
    id: "portability-shred",
    labelAr: "التصدير الكامل والإتلاف التشفيري (S-03 / S-06)",
    shortLabelAr: "التصدير والإتلاف",
    Icon: Flame,
  },
];

const SAMPLE_SENSITIVE_TEXT_AR =
  "تقرير متابعة الطالب (بيان اختباري): رقم الهوية 1098765432، جوال ولي الأمر 0551234567، البريد parent.test@example.sa، رقم الآيبان SA4420000001234567891234، ملاحظة صحية اختبارية: لديه تشخيص ربو مزمن ويستخدم بخاخ فنتولين عند الحاجة.";

const VACATION_PRESETS = [
  "إجازة منتصف الفصل الدراسي",
  "الإجازة الصيفية للعام الدراسي",
  "إجازة عيد الفطر المبارك",
  "إجازة عيد الأضحى المبارك",
  "إجازة نهاية أسبوع مطوّلة",
] as const;

export interface AiKnowledgeGovernanceViewProps {
  activeTab: AiKnowledgeTabId;
  onTabChange: (tab: AiKnowledgeTabId) => void;
  numeralMode: NumeralMode;
  isOrgOwner: boolean;
  stores: readonly RagStoreSummaryView[];
  documents: readonly RagDocumentRowView[];
  activeStoreKind: RagStoreKind;
  onActiveStoreKindChange: (kind: RagStoreKind) => void;
  queryResult?: RagQueryResultView | null;
  redactionPreview?: RedactionPreviewResultView | null;
  policies: GovernancePoliciesView;
  shredEvents: readonly CryptoShredEventView[];
  lastExportSummary?: PortabilityExportSummaryView | null;
  isIngestingDoc?: boolean;
  deletingDocId?: number | null;
  isQueryingRag?: boolean;
  isPreviewingRedaction?: boolean;
  isSavingPolicies?: boolean;
  exportingFormat?: "json" | "csv" | null;
  isExecutingShred?: boolean;
  onIngestDocument: (input: {
    storeKind: RagStoreKind;
    titleAr: string;
    sourceLabel: string;
    rawContent: string;
    faceBlurApplied: boolean;
  }) => void | Promise<void>;
  onDeleteDocument: (documentId: number) => void | Promise<void>;
  onQueryRag: (input: {
    query: string;
    storeKinds: RagStoreKind[];
  }) => void | Promise<void>;
  onPreviewRedaction: (input: {
    rawText: string;
    simulateFaceBlur: boolean;
  }) => void | Promise<void>;
  onUpdatePolicies: (input: {
    aiProcessingOptOut: boolean;
    aiOptOutReasonAr?: string;
    vacationModeEnabled: boolean;
    vacationStartDateIso?: string;
    vacationEndDateIso?: string;
    vacationLabelAr?: string;
    pauseNonCriticalReminders: boolean;
    pauseSlaEscalations: boolean;
  }) => void | Promise<void>;
  onExportTenantBundle: (format: "json" | "csv") => void | Promise<void>;
  onExecuteCryptoShred: (input: {
    confirmationPhrase: string;
    reasonAr: string;
  }) => void | Promise<void>;
}

export function AiKnowledgeGovernanceView({
  activeTab,
  onTabChange,
  numeralMode,
  isOrgOwner,
  stores,
  documents,
  activeStoreKind,
  onActiveStoreKindChange,
  queryResult = null,
  redactionPreview = null,
  policies,
  shredEvents,
  lastExportSummary = null,
  isIngestingDoc = false,
  deletingDocId = null,
  isQueryingRag = false,
  isPreviewingRedaction = false,
  isSavingPolicies = false,
  exportingFormat = null,
  isExecutingShred = false,
  onIngestDocument,
  onDeleteDocument,
  onQueryRag,
  onPreviewRedaction,
  onUpdatePolicies,
  onExportTenantBundle,
  onExecuteCryptoShred,
}: AiKnowledgeGovernanceViewProps) {
  const idPrefix = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shredDialogRef = useRef<HTMLDialogElement | null>(null);

  // Tab 1 state: RAG ingest & citation search
  const [docTitle, setDocTitle] = useState("");
  const [docSource, setDocSource] = useState("");
  const [docContent, setDocContent] = useState("");
  const [docFaceBlur, setDocFaceBlur] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStores, setSearchStores] = useState<RagStoreKind[]>([
    "moe_regulations_1448",
    "etec_evidence_rubrics",
    "school_operational_templates",
    "teacher_private_corpus",
  ]);

  // Tab 2 state: Live PDPL Redaction Preview
  const [redactionInput, setRedactionInput] = useState(SAMPLE_SENSITIVE_TEXT_AR);
  const [simulateFaceBlur, setSimulateFaceBlur] = useState(true);

  // Tab 3 state: Governance Policies (S-04 AI Opt-Out & S-05 Vacation Mode)
  const [aiOptOut, setAiOptOut] = useState(policies.aiProcessingOptOut);
  const [aiOptOutReason, setAiOptOutReason] = useState(policies.aiOptOutReasonAr);
  const [vacationEnabled, setVacationEnabled] = useState(policies.vacationModeEnabled);
  const [vacationStart, setVacationStart] = useState(policies.vacationStartDateIso);
  const [vacationEnd, setVacationEnd] = useState(policies.vacationEndDateIso);
  const [vacationLabel, setVacationLabel] = useState(
    policies.vacationLabelAr || VACATION_PRESETS[0],
  );
  const [pauseReminders, setPauseReminders] = useState(policies.pauseNonCriticalReminders);
  const [pauseEscalations, setPauseEscalations] = useState(policies.pauseSlaEscalations);

  // Tab 4 state: Crypto-Shredding Native <dialog> Modal
  const [shredModalOpen, setShredModalOpen] = useState(false);
  const [shredConfirmPhrase, setShredConfirmPhrase] = useState("");
  const [shredReason, setShredReason] = useState("");

  useEffect(() => {
    setAiOptOut(policies.aiProcessingOptOut);
    setAiOptOutReason(policies.aiOptOutReasonAr);
    setVacationEnabled(policies.vacationModeEnabled);
    setVacationStart(policies.vacationStartDateIso);
    setVacationEnd(policies.vacationEndDateIso);
    setVacationLabel(policies.vacationLabelAr || VACATION_PRESETS[0]);
    setPauseReminders(policies.pauseNonCriticalReminders);
    setPauseEscalations(policies.pauseSlaEscalations);
  }, [policies]);

  // Sync native HTML <dialog> modal via showModal() / close() (Modern Web Guidance `dialog`)
  useEffect(() => {
    const dialog = shredDialogRef.current;
    if (!dialog) return;
    if (shredModalOpen && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      }
    } else if (!shredModalOpen && dialog.open) {
      dialog.close();
    }
  }, [shredModalOpen]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let targetIdx: number | null = null;
    // RTL tablist: ArrowLeft advances forward, ArrowRight goes backward
    if (event.key === "ArrowLeft") {
      targetIdx = (currentIdx + 1) % TABS.length;
    } else if (event.key === "ArrowRight") {
      targetIdx = (currentIdx - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      targetIdx = 0;
    } else if (event.key === "End") {
      targetIdx = TABS.length - 1;
    }
    if (targetIdx !== null) {
      event.preventDefault();
      const targetTab = TABS[targetIdx];
      if (targetTab) {
        onTabChange(targetTab.id);
        tabRefs.current[targetIdx]?.focus();
      }
    }
  };

  const handleFileImportText = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      if (!docTitle.trim()) {
        setDocTitle(file.name.replace(/\.[^.]+$/, ""));
      }
      if (!docSource.trim()) {
        setDocSource(file.name);
      }
      setDocContent(text.slice(0, 20_000));
    } catch {
      // safe noop
    }
  };

  const handleIngestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || docContent.trim().length < 15) return;
    await onIngestDocument({
      storeKind: activeStoreKind,
      titleAr: docTitle.trim(),
      sourceLabel: docSource.trim() || "مستند مدرسي مرفوع",
      rawContent: docContent.trim(),
      faceBlurApplied: docFaceBlur,
    });
    setDocTitle("");
    setDocSource("");
    setDocContent("");
  };

  const handleSearchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 3) return;
    const targetStores = searchStores.length > 0 ? searchStores : [activeStoreKind];
    await onQueryRag({ query: searchQuery.trim(), storeKinds: targetStores });
  };

  const handlePreviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!redactionInput.trim()) return;
    await onPreviewRedaction({
      rawText: redactionInput,
      simulateFaceBlur,
    });
  };

  const handlePoliciesSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onUpdatePolicies({
      aiProcessingOptOut: aiOptOut,
      aiOptOutReasonAr: aiOptOutReason.trim() || undefined,
      vacationModeEnabled: vacationEnabled,
      vacationStartDateIso: vacationStart || undefined,
      vacationEndDateIso: vacationEnd || undefined,
      vacationLabelAr: vacationLabel.trim() || undefined,
      pauseNonCriticalReminders: pauseReminders,
      pauseSlaEscalations: pauseEscalations,
    });
  };

  const isShredPhraseExact = shredConfirmPhrase.trim() === CRYPTO_SHRED_CONFIRM_PHRASE_AR;
  const canExecuteShred = isOrgOwner && isShredPhraseExact && shredReason.trim().length >= 5;

  const handleShredConfirmSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canExecuteShred) return;
    await onExecuteCryptoShred({
      confirmationPhrase: shredConfirmPhrase.trim(),
      reasonAr: shredReason.trim(),
    });
    setShredConfirmPhrase("");
    setShredReason("");
    setShredModalOpen(false);
  };

  const activeStoreDocs = documents.filter((d) => d.storeKind === activeStoreKind);

  return (
    <div className="space-y-6" data-testid="ai-knowledge-governance-view">
      {/* Keyboard-Accessible Single-Row Scrollable Tablist (Modern Web Guidance `tabs`) */}
      <div className="rounded-2xl border border-[#B7CEB8]/80 bg-white p-1.5 shadow-xs">
        <div
          role="tablist"
          aria-label="أقسام مركز المعرفة الذكية وحوكمة PDPL"
          className="flex flex-nowrap items-center gap-1 overflow-x-auto"
        >
          {TABS.map((tab, idx) => {
            const selected = activeTab === tab.id;
            const Icon = tab.Icon;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`${idPrefix}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                data-testid={`ai-gov-tab-${tab.id}`}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`relative flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                  selected
                    ? "bg-[#063330] text-white after:absolute after:inset-x-3 after:bottom-0 after:border-b-2 after:border-[#D4AF37] after:content-['']"
                    : "text-[#2D4541] hover:bg-[#F6F9F4]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formatCommerceText(tab.labelAr, numeralMode)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: Drive RAG 4 Knowledge Stores + Grounded Citation Search */}
      <section
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-rag-stores`}
        hidden={activeTab !== "rag-stores"}
        data-testid="ai-gov-panel-rag-stores"
        className="space-y-6"
      >
        {activeTab === "rag-stores" && (
          <>
            {/* 4 Knowledge Store Cards */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="rag-4-stores-grid">
              {stores.map((store) => {
                const isSelected = activeStoreKind === store.kind;
                return (
                  <button
                    key={store.kind}
                    type="button"
                    data-testid={`rag-store-card-${store.kind}`}
                    aria-pressed={isSelected}
                    onClick={() => onActiveStoreKindChange(store.kind)}
                    className={`flex flex-col justify-between rounded-2xl border p-4 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                      isSelected
                        ? "border-[#0D5C46] bg-[#F4FBF7] ring-2 ring-[#0D5C46]/20"
                        : "border-slate-200 bg-white hover:border-[#B7CEB8]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-[#063330] px-2.5 py-0.5 text-[10px] font-extrabold text-[#F3DFA2]">
                          {store.scopeLabelAr}
                        </span>
                        <span className="text-[11px] font-extrabold text-[#0D5C46]">
                          {formatCommerceCount(store.documentCount, "document", numeralMode)}
                        </span>
                      </div>
                      <h2 className="mt-2.5 text-sm font-black text-[#063330]">
                        {formatCommerceText(store.titleAr, numeralMode)}
                      </h2>
                      <p className="mt-1 text-[11px] leading-5 text-slate-600">
                        {formatCommerceText(store.descriptionAr, numeralMode)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Grounded Citation Search */}
            <div className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6">
              <h2
                className="flex items-center gap-2 text-lg font-black text-[#063330]"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                <FileSearch className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                البحث المعرفي الموثق بالاستشهادات (Drive RAG)
              </h2>
              <p className="mt-1 text-xs text-[#2D4541]">
                يمر كل استعلام عبر حارس PDPL المحلي (`pdpl-egress-spy`)، وعند تفعيل AI Opt-Out يعمل البحث محليًا بنسبة 100% دون أي نداء خارجي.
              </p>

              <form
                onSubmit={(e) => void handleSearchSubmit(e)}
                data-testid="rag-search-form"
                className="mt-4 space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="search"
                    aria-label="سؤال البحث في مخازن المعرفة"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="مثال: ما ضوابط خطة التحسين المدرسي ومؤشرات الامتثال الثمانية في 1448هـ؟"
                    className="min-h-11 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    data-testid="rag-search-submit-btn"
                    disabled={isQueryingRag || searchQuery.trim().length < 3}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2 text-xs font-extrabold text-white transition hover:bg-[#094736] disabled:opacity-50"
                  >
                    <Search className="h-4 w-4" aria-hidden="true" />
                    {isQueryingRag ? "جارٍ البحث..." : "بحث مع استشهادات"}
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {stores.map((s) => {
                    const checked = searchStores.includes(s.kind);
                    return (
                      <label
                        key={s.kind}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSearchStores((prev) =>
                              prev.includes(s.kind)
                                ? prev.filter((k) => k !== s.kind)
                                : [...prev, s.kind],
                            )
                          }
                        />
                        {formatCommerceText(s.titleAr, numeralMode)}
                      </label>
                    );
                  })}
                </div>
              </form>

              {queryResult && (
                <div
                  data-testid="rag-query-result"
                  className="mt-5 space-y-3 rounded-2xl border border-[#B7CEB8] bg-[#F6F9F4] p-4"
                >
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#063330] px-2.5 py-0.5 font-extrabold text-[#F3DFA2]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {queryResult.aiOptOutActive || queryResult.engineMode === "deterministic_local"
                        ? "وضع محلي حتمي (0 مكالمات خارجية)"
                        : "إجابة موثّقة عبر AI منقّح"}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-bold text-emerald-900">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      {queryResult.egressClean ? "فحص PDPL Egress: نظيف 100%" : "تم الحجب"}
                    </span>
                    <span className="font-bold text-[#2D4541]">
                      {formatCommerceCount(queryResult.citations.length, "citation", numeralMode)}
                    </span>
                  </div>

                  <p className="whitespace-pre-line text-xs leading-7 text-[#0C1F1D]">
                    {formatCommerceText(queryResult.answerAr, numeralMode)}
                  </p>

                  {queryResult.citations.length > 0 && (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {queryResult.citations.map((cit, i) => (
                        <article
                          key={`${cit.documentId}-${i}`}
                          data-testid={`rag-citation-${cit.documentId}`}
                          className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-[#735208]">
                            <span>{RAG_STORE_METADATA_MAP[cit.storeKind]?.scopeLabelAr}</span>
                            <span>{cit.sourceLabel}</span>
                          </div>
                          <h3 className="mt-1 font-extrabold text-[#063330]">{cit.titleAr}</h3>
                          <p className="mt-1 line-clamp-3 text-[11px] leading-5 text-slate-600">
                            {formatCommerceText(cit.snippetAr, numeralMode)}
                          </p>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Ingest Redacted Document & Store Documents List */}
            <div className="grid gap-6 lg:grid-cols-2">
              <form
                onSubmit={(e) => void handleIngestSubmit(e)}
                data-testid="rag-ingest-form"
                className="space-y-3 rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm"
              >
                <h3 className="flex items-center gap-2 text-base font-black text-[#063330]">
                  <Upload className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                  رفع وثيقة منقّحة إلى:{" "}
                  <span className="text-[#735208]">
                    {RAG_STORE_METADATA_MAP[activeStoreKind]?.titleAr}
                  </span>
                </h3>
                <p className="text-[11px] leading-5 text-slate-600">
                  يُجرى التنقيح المحلي وإزالة الهويات الوطنية وأرقام الجوال والآيبان والتشخيصات الطبية تلقائيًا قبل الفهرسة.
                </p>

                <label className="block text-xs font-bold text-[#063330]">
                  عنوان الوثيقة
                  <input
                    type="text"
                    required
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="مثال: دليل إجراءات الاختبارات والانتظار 1448هـ"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </label>

                <label className="block text-xs font-bold text-[#063330]">
                  مصدر الوثيقة / رقم التعميم
                  <input
                    type="text"
                    value={docSource}
                    onChange={(e) => setDocSource(e.target.value)}
                    placeholder="مثال: تعميم وزاري 1448 / خطة المدرسة"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </label>

                <label className="block text-xs font-bold text-[#063330]">
                  استيراد ملف نصي محلي (TXT / MD — اختياري)
                  <input
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    aria-label="استيراد ملف نصي لمخزن المعرفة"
                    onChange={(e) => void handleFileImportText(e.target.files?.[0])}
                    className="mt-1 block w-full text-xs text-slate-600"
                  />
                </label>

                <label className="block text-xs font-bold text-[#063330]">
                  نص الوثيقة (سيُنَقَّح محليًا قبل التخزين)
                  <textarea
                    rows={4}
                    required
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                    placeholder="أدخل أو الصق محتوى اللائحة أو الدليل التنظيمي..."
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs leading-6 text-slate-900"
                  />
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#063330]">
                  <input
                    type="checkbox"
                    checked={docFaceBlur}
                    onChange={(e) => setDocFaceBlur(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                  />
                  تفعيل التحقق المحلي لطمس الوجوه للصور المرفقة (YuNet / Local Blur)
                </label>

                <button
                  type="submit"
                  data-testid="rag-ingest-submit-btn"
                  disabled={isIngestingDoc || !docTitle.trim() || docContent.trim().length < 15}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-extrabold text-white transition hover:bg-[#094736] disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  {isIngestingDoc ? "جارٍ التنقيح والفهرسة..." : "تنقيح وفهرسة الوثيقة في المخزن"}
                </button>
              </form>

              <div className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-base font-black text-[#063330]">
                    <BookOpen className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                    الوثائق المفهرسة في هذا المخزن
                  </h3>
                  <span className="rounded-full bg-[#F6F9F4] px-2.5 py-0.5 text-[11px] font-bold text-[#063330]">
                    {formatCommerceCount(activeStoreDocs.length, "document", numeralMode)}
                  </span>
                </div>

                {activeStoreDocs.length === 0 ? (
                  <p className="mt-4 rounded-2xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
                    لا توجد وثائق مفهرسة في هذا المخزن بعد.
                  </p>
                ) : (
                  <ul className="mt-4 space-y-2.5">
                    {activeStoreDocs.map((doc) => (
                      <li
                        key={doc.id}
                        data-testid={`rag-doc-item-${doc.id}`}
                        className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="font-extrabold text-[#063330]">{doc.titleAr}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {doc.sourceLabel} ·{" "}
                            {formatCommerceCount(doc.redactionsCount, "redaction", numeralMode)}
                            {doc.faceBlurApplied ? " · طمس وجوه مفعّل" : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={deletingDocId === doc.id}
                          onClick={() => void onDeleteDocument(doc.id)}
                          aria-label={`حذف الوثيقة ${doc.titleAr}`}
                          className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-red-200 bg-white px-3 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          حذف
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      {/* TAB 2: Live PDPL Local Redaction & Face-Blur Preview */}
      <section
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-pdpl-redaction`}
        hidden={activeTab !== "pdpl-redaction"}
        data-testid="ai-gov-panel-pdpl-redaction"
        className="space-y-6"
      >
        {activeTab === "pdpl-redaction" && (
          <div className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <h2
                  className="flex items-center gap-2 text-lg font-black text-[#063330]"
                  style={{ fontFamily: "'Tajawal', sans-serif" }}
                >
                  <EyeOff className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                  فحص التنقيح المحلي وطمس الوجوه قبل أي استدعاء AI (`PDPL`)
                </h2>
                <p className="mt-1 text-xs text-[#2D4541]">
                  اختبر مباشرة كيف يزيل سيرس أرقام الهوية الوطنية والإقامة والجوال السعودي والآيبان والبريد الإلكتروني والمصطلحات الطبية محليًا قبل خروج أي طلب.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRedactionInput(SAMPLE_SENSITIVE_TEXT_AR)}
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFBEB] px-3.5 py-1.5 text-xs font-extrabold text-[#3F2E05] hover:bg-[#FEF3C7]"
              >
                تعبئة نص تجريبي ببيانات حساسة
              </button>
            </div>

            <form
              onSubmit={(e) => void handlePreviewSubmit(e)}
              data-testid="pdpl-redaction-preview-form"
              className="mt-4 space-y-4"
            >
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block text-xs font-bold text-[#063330]">
                  النص الأصلي (يُعالج محليًا داخل الخادم الآمن فقط)
                  <textarea
                    rows={6}
                    data-testid="pdpl-redaction-input"
                    value={redactionInput}
                    onChange={(e) => setRedactionInput(e.target.value)}
                    className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50/60 p-3 text-xs leading-6 text-slate-900"
                  />
                </label>

                <div
                  data-testid="pdpl-redaction-result"
                  className="flex flex-col justify-between rounded-2xl border border-emerald-200 bg-[#F4FBF7] p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#063330]">
                        الناتج المنقّح الجاهز للخروج الآمن
                      </span>
                      {redactionPreview && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#0D5C46] px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          {formatCommerceCount(redactionPreview.redactionsCount, "redaction", numeralMode)}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-[#0C1F1D]">
                      {redactionPreview
                        ? redactionPreview.redactedText
                        : "اضغط «تشغيل فحص التنقيح المحلي» لمعاينة النص المنقّح وإثبات خلوّه من أي بيانات تعريفية."}
                    </p>
                  </div>

                  {redactionPreview && (
                    <div className="mt-3 space-y-2 border-t border-emerald-200/70 pt-3">
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(redactionPreview.categories).map(([cat, count]) => (
                          <span
                            key={cat}
                            className="rounded-lg border border-emerald-200 bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-950"
                          >
                            {REDACTION_CATEGORY_LABELS_AR[cat] ?? cat}:{" "}
                            {formatCommerceNumber(count, numeralMode)}
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] font-extrabold text-[#0D5C46]">
                        {redactionPreview.faceBlurApplied
                          ? `طمس الوجوه المحلي (YuNet / Pixelation): مفعّل (${formatCommerceNumber(redactionPreview.blurredFacesCount, numeralMode)} منطقة معالجة محليًا)`
                          : "حالة الخروج الآمن: نظيف 100% وفق نظام حماية البيانات الشخصية (PDPL)."}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#063330]">
                  <input
                    type="checkbox"
                    checked={simulateFaceBlur}
                    onChange={(e) => setSimulateFaceBlur(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                  />
                  إدراج فحص طمس الوجوه المحلي للصور (ONNX YuNet + طمس حتمي)
                </label>

                <button
                  type="submit"
                  data-testid="pdpl-redaction-run-btn"
                  disabled={isPreviewingRedaction || !redactionInput.trim()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-[#094736] disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  {isPreviewingRedaction ? "جارٍ الفحص المحلي..." : "تشغيل فحص التنقيح المحلي"}
                </button>
              </div>
            </form>
          </div>
        )}
      </section>

      {/* TAB 3: Governance Policies (`S-04` AI Opt-Out + `S-05` Saudi School Vacation Mode) */}
      <section
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-governance-policies`}
        hidden={activeTab !== "governance-policies"}
        data-testid="ai-gov-panel-governance-policies"
        className="space-y-6"
      >
        {activeTab === "governance-policies" && (
          <form onSubmit={(e) => void handlePoliciesSubmit(e)} className="space-y-6">
            {/* S-04 AI Processing Opt-Out */}
            <div
              data-testid="policy-ai-opt-out-card"
              className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#063330] px-2.5 py-0.5 text-[10px] font-extrabold text-[#F3DFA2]">
                    سياسة S-04 · السيادة المعرفية
                  </span>
                  <h2 className="mt-2 text-lg font-black text-[#063330]">
                    إيقاف المعالجة بالذكاء الاصطناعي السحابي (AI Processing Opt-Out)
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-[#2D4541]">
                    عند التفعيل، تتوقف جميع استدعاءات النماذج السحابية الخارجية فورًا (0 مكالمات خارجية)، وتتحول مخازن المعرفة والاستشهادات والتقارير إلى المحرك المحلي الحتمي بالكامل.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={aiOptOut}
                  data-testid="toggle-ai-opt-out"
                  onClick={() => setAiOptOut((v) => !v)}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-xs font-extrabold transition ${
                    aiOptOut
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                      : "border-slate-300 bg-slate-50 text-slate-800"
                  }`}
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  {aiOptOut ? "مفعّل: وضع محلي 100%" : "معطّل: AI منقّح مفعّل"}
                </button>
              </div>

              <label className="mt-4 block text-xs font-bold text-[#063330]">
                سبب السياسة أو الملاحظة الإدارية (اختياري)
                <input
                  type="text"
                  value={aiOptOutReason}
                  onChange={(e) => setAiOptOutReason(e.target.value)}
                  placeholder="مثال: اعتماد التشغيل المحلي الكامل وفق سياسة الخصوصية المدرسية"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </label>
            </div>

            {/* S-05 Saudi School Vacation Mode */}
            <div
              data-testid="policy-vacation-mode-card"
              className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#C8A24B] bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-extrabold text-[#3F2E05]">
                    سياسة S-05 · التقويم السعودي
                  </span>
                  <h2 className="mt-2 flex items-center gap-2 text-lg font-black text-[#063330]">
                    <CalendarOff className="h-5 w-5 text-[#735208]" aria-hidden="true" />
                    وضع الإجازة المدرسية السعودية (School Vacation Mode)
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-[#2D4541]">
                    يوقف التذكيرات غير الحرجة وعدّادات التصعيد التلقائي طوال فترة الإجازة المحددة، مع بقاء الوصول للقراءة والطوارئ سليمًا.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={vacationEnabled}
                  data-testid="toggle-vacation-mode"
                  onClick={() => setVacationEnabled((v) => !v)}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-xs font-extrabold transition ${
                    vacationEnabled
                      ? "border-[#C8A24B] bg-[#FFFBEB] text-[#3F2E05]"
                      : "border-slate-300 bg-slate-50 text-slate-800"
                  }`}
                >
                  {vacationEnabled ? "وضع الإجازة مفعّل" : "وضع الإجازة متوقف"}
                </button>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <label className="text-xs font-bold text-[#063330]">
                  مسمى الإجازة
                  <input
                    type="text"
                    list={`${idPrefix}-vacation-presets`}
                    value={vacationLabel}
                    onChange={(e) => setVacationLabel(e.target.value)}
                    placeholder="إجازة منتصف الفصل"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                  <datalist id={`${idPrefix}-vacation-presets`}>
                    {VACATION_PRESETS.map((preset) => (
                      <option key={preset} value={preset} />
                    ))}
                  </datalist>
                </label>

                <label className="text-xs font-bold text-[#063330]">
                  تاريخ بداية الإجازة
                  <input
                    type="date"
                    aria-label="تاريخ بداية الإجازة المدرسية"
                    value={vacationStart}
                    onChange={(e) => setVacationStart(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </label>

                <label className="text-xs font-bold text-[#063330]">
                  تاريخ نهاية الإجازة
                  <input
                    type="date"
                    aria-label="تاريخ نهاية الإجازة المدرسية"
                    value={vacationEnd}
                    min={vacationStart || undefined}
                    onChange={(e) => setVacationEnd(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </label>
              </div>

              <div className="mt-4 flex flex-wrap gap-4 text-xs font-bold text-[#063330]">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pauseReminders}
                    onChange={(e) => setPauseReminders(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                  />
                  تعليق التذكيرات الروتينية غير الحرجة
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pauseEscalations}
                    onChange={(e) => setPauseEscalations(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                  />
                  تجميد عدّادات التصعيد ومهل المراجعة (SLA)
                </label>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                data-testid="save-governance-policies-btn"
                disabled={isSavingPolicies}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#094736] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {isSavingPolicies ? "جارٍ حفظ السياسات..." : "حفظ سياسات الحوكمة للمدرسة"}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* TAB 4: Full Tenant Portability Export (S-06) + Owner-Only Crypto-Shredding (S-03) */}
      <section
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-portability-shred`}
        hidden={activeTab !== "portability-shred"}
        data-testid="ai-gov-panel-portability-shred"
        className="space-y-6"
      >
        {activeTab === "portability-shred" && (
          <>
            {/* S-06 Full Tenant Portability Export */}
            <div
              data-testid="tenant-portability-export-card"
              className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
            >
              <span className="inline-flex items-center gap-1 rounded-full bg-[#063330] px-2.5 py-0.5 text-[10px] font-extrabold text-[#F3DFA2]">
                سياسة S-06 · قابلية نقل البيانات (Data Portability)
              </span>
              <h2
                className="mt-2 text-lg font-black text-[#063330]"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                التصدير الكامل لبيانات المدرسة (JSON / CSV متوافق مع Excel)
              </h2>
              <p className="mt-1 text-xs leading-6 text-[#2D4541]">
                يمكّن مالك أو مدير المدرسة من تصدير نسخة تشغيلية كاملة (الأعمال، الجداول، المناوبات، التجارب، حزم مدرسة بلا ورق، الزيارات الصفية، والفواتير) مع بصمة SHA-256 واستبعاد صارم للخزنة الطبية السرية وتجزئات كلمات المرور.
              </p>

              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  data-testid="export-tenant-json-btn"
                  disabled={!isOrgOwner || exportingFormat !== null}
                  onClick={() => void onExportTenantBundle("json")}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-[#094736] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {exportingFormat === "json" ? "جارٍ التصدير..." : "تصدير الحزمة الكاملة (JSON)"}
                </button>
                <button
                  type="button"
                  data-testid="export-tenant-csv-btn"
                  disabled={!isOrgOwner || exportingFormat !== null}
                  onClick={() => void onExportTenantBundle("csv")}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#0D5C46] bg-[#F4FBF7] px-5 py-2.5 text-xs font-extrabold text-[#063330] transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {exportingFormat === "csv" ? "جارٍ التصدير..." : "تصدير جداول المدرسة (CSV UTF-8 BOM)"}
                </button>
              </div>

              {!isOrgOwner && (
                <p className="mt-3 text-xs font-bold text-amber-800">
                  التصدير الشامل على مستوى المدرسة محصور بمالك المدرسة أو مديرها المعتمد.
                </p>
              )}

              {lastExportSummary && (
                <div
                  role="status"
                  data-testid="tenant-export-receipt"
                  className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950"
                >
                  <p className="font-extrabold">
                    تم تجهيز التصدير ({lastExportSummary.format.toUpperCase()}):{" "}
                    <span className="font-mono" dir="ltr">
                      {lastExportSummary.filename}
                    </span>
                  </p>
                  <p className="mt-1 text-[11px]">
                    عدد السجلات:{" "}
                    <strong>{formatCommerceCount(lastExportSummary.totalRecords, "record", numeralMode)}</strong>{" "}
                    · بصمة التحقق SHA-256:{" "}
                    <span className="font-mono break-all" dir="ltr">
                      {lastExportSummary.checksumSha256}
                    </span>
                  </p>
                </div>
              )}
            </div>

            {/* S-03 Owner-Only Crypto-Shredding Danger Zone */}
            <div
              data-testid="crypto-shred-danger-card"
              className="rounded-3xl border-2 border-red-200 bg-gradient-to-l from-red-50/80 via-white to-amber-50/40 p-5 shadow-sm sm:p-6"
            >
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-700 px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                    <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                    سياسة S-03 · إتلاف تشفيري غير قابل للعكس (Crypto-Shredding)
                  </span>
                  <h2
                    className="mt-2 text-lg font-black text-red-950"
                    style={{ fontFamily: "'Tajawal', sans-serif" }}
                  >
                    الإتلاف التشفيري النهائي لمفاتيح خزنة هويات الطلاب (PDPL)
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-red-900">
                    يقوم هذا الإجراء بإتلاف إصدار مفتاح الخزنة (الإصدار الحالي:{" "}
                    <strong>{formatCommerceNumber(policies.vaultKeyVersion, numeralMode)}</strong>)
                    واستبدال النصوص المشفرة في خزنة الهوية بكتل طمس عشوائية تجعل استعادة الهويات مستحيلة رياضيًا، مع إصدار شهادة إتلاف موثقة ببصمة SHA-256.
                  </p>
                </div>

                <button
                  type="button"
                  data-testid="open-crypto-shred-modal-btn"
                  disabled={!isOrgOwner}
                  onClick={() => setShredModalOpen(true)}
                  className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-red-700 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Flame className="h-4 w-4" aria-hidden="true" />
                  {isOrgOwner ? "بدء الإتلاف التشفيري للمفاتيح" : "حصري لمالك المدرسة"}
                </button>
              </div>

              {/* Immutable Shredding Events Audit List */}
              {shredEvents.length > 0 && (
                <div className="mt-5 border-t border-red-200/70 pt-4">
                  <h3 className="text-xs font-black text-red-950">
                    سجل شهادات الإتلاف التشفيري الموثقة (غير قابل للتعديل)
                  </h3>
                  <ul className="mt-2.5 space-y-2">
                    {shredEvents.map((ev) => (
                      <li
                        key={ev.id}
                        data-testid={`crypto-shred-event-${ev.id}`}
                        className="rounded-xl border border-red-200 bg-white p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-extrabold text-red-900" dir="ltr">
                            {ev.receiptCode}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {formatCommerceText(ev.executedAtIso.slice(0, 16), numeralMode)}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-800">{ev.reasonAr}</p>
                        <p className="mt-1 text-[11px] text-slate-600">
                          السجلات المتلفة:{" "}
                          <strong>{formatCommerceCount(ev.shreddedRowsCount, "record", numeralMode)}</strong>{" "}
                          · شهادة SHA-256:{" "}
                          <span className="font-mono break-all" dir="ltr">
                            {ev.destructionCertificateHash}
                          </span>
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Native HTML <dialog> Owner-Only Crypto-Shredding Confirmation Modal (Modern Web Guidance `dialog`) */}
      <dialog
        ref={shredDialogRef}
        data-testid="crypto-shred-modal"
        aria-labelledby={`${idPrefix}-shred-dialog-title`}
        onClose={() => setShredModalOpen(false)}
        className="m-auto w-[min(92vw,34rem)] rounded-3xl border-2 border-red-300 bg-white p-6 text-right shadow-2xl overscroll-contain backdrop:bg-slate-950/60 backdrop:overscroll-contain"
        dir="rtl"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-100 text-red-700">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id={`${idPrefix}-shred-dialog-title`}
              className="text-lg font-black text-red-950"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              تأكيد الإتلاف التشفيري النهائي لمفاتيح المدرسة
            </h2>
            <p className="mt-1 text-xs leading-6 text-slate-700">
              هذا الإجراء نهائي ولا يمكن التراجع عنه. لتأكيد التنفيذ، اكتب العبارة العربية التالية حرفيًا:
            </p>
            <p
              data-testid="crypto-shred-required-phrase"
              className="mt-2 select-all rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-center text-sm font-black text-red-900"
            >
              {CRYPTO_SHRED_CONFIRM_PHRASE_AR}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleShredConfirmSubmit(e)} className="mt-4 space-y-3">
          <label className="block text-xs font-bold text-slate-800">
            عبارة التأكيد الإلزامية
            <input
              type="text"
              data-testid="crypto-shred-confirm-input"
              value={shredConfirmPhrase}
              onChange={(e) => setShredConfirmPhrase(e.target.value)}
              placeholder={CRYPTO_SHRED_CONFIRM_PHRASE_AR}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <label className="block text-xs font-bold text-slate-800">
            سبب الإتلاف التشفيري (يُحفظ في سجل التدقيق الدائم)
            <textarea
              rows={2}
              data-testid="crypto-shred-reason-input"
              value={shredReason}
              onChange={(e) => setShredReason(e.target.value)}
              placeholder="مثال: انتهاء العام الدراسي وتنفيذ طلب الإتلاف النظامي وفق PDPL"
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              autoFocus
              data-testid="crypto-shred-cancel-btn"
              onClick={() => setShredModalOpen(false)}
              className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
            >
              إلغاء وتراجع
            </button>
            <button
              type="submit"
              data-testid="crypto-shred-confirm-submit-btn"
              disabled={!canExecuteShred || isExecutingShred}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-red-700 px-5 py-2 text-xs font-extrabold text-white transition hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Flame className="h-4 w-4" aria-hidden="true" />
              {isExecutingShred ? "جارٍ الإتلاف التشفيري..." : "تنفيذ الإتلاف النهائي"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

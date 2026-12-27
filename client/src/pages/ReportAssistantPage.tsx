import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Loader2,
  Presentation,
  ShieldAlert,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import { resolveAutoFillIdentity } from "@/lib/report-identity-autofill";
import { trpc } from "@/lib/trpc";
import { hasForbiddenMinistryClaim, REPORT_IDENTITY_VERSION } from "@shared/report-appearance";
import {
  UNMEASURED_IMPACT_LABEL,
  type AssistantDraftProposal,
  type PdfProvenanceResult,
  type ReportAssistantIntent,
} from "@shared/report-assistant";
import { REPORT_TEMPLATE_OPTIONS } from "@shared/report-projection";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("تعذرت قراءة الملف"));
    reader.readAsDataURL(file);
  });
}

function triggerBase64Download(base64: string, mimeType: string, filename: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReportAssistantPage() {
  const [location, setLocation] = useLocation();
  const initialWorkId = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    const raw = new URLSearchParams(window.location.search).get("workId");
    const parsed = raw ? Number(raw) : NaN;
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }, []);

  const [intent, setIntent] = useState<ReportAssistantIntent>("write_from_inputs");
  const [promptText, setPromptText] = useState("");
  const [templateId, setTemplateId] = useState<string>("");
  const [executionDate, setExecutionDate] = useState("");
  const [audience, setAudience] = useState("");
  const [impactNote, setImpactNote] = useState<string>(UNMEASURED_IMPACT_LABEL);
  const [schoolName, setSchoolName] = useState("");
  const [schoolAutoFillSource, setSchoolAutoFillSource] = useState<string | null>(null);
  const [targetWorkId, setTargetWorkId] = useState<number | undefined>(initialWorkId);
  const [workTitle, setWorkTitle] = useState("");
  const [referenceText, setReferenceText] = useState("");
  const [pdfTextSnippet, setPdfTextSnippet] = useState("");
  const [pdfBase64, setPdfBase64] = useState<string | undefined>();
  const [docxBase64, setDocxBase64] = useState<string | undefined>();
  const [formFieldValues, setFormFieldValues] = useState<Record<string, string>>({
    subject: "",
    executionDate: "",
    summary: "",
  });

  const [provenance, setProvenance] = useState<PdfProvenanceResult | null>(null);
  const [confirmedMetricIds, setConfirmedMetricIds] = useState<string[]>([]);
  const [metricOverrides, setMetricOverrides] = useState<Record<string, string>>({});
  const [proposal, setProposal] = useState<AssistantDraftProposal | null>(null);
  const [editableSummary, setEditableSummary] = useState("");
  const [editableResults, setEditableResults] = useState("");
  const [selectedAssetIds, setSelectedAssetIds] = useState<number[]>([]);
  const [appliedWorkId, setAppliedWorkId] = useState<number | undefined>();
  const [selectedCriterionCode, setSelectedCriterionCode] = useState("std-8");
  const [linkedCriteria, setLinkedCriteria] = useState<Array<{ code: string; title: string; assetId: number }>>([]);
  const linkedCriterionDone = linkedCriteria.some(c => c.code === selectedCriterionCode);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [filledDocxResult, setFilledDocxResult] = useState<{
    filledDocxBase64: string;
    flaggedCells: string[];
    mappedCount: number;
  } | null>(null);
  const [inspiredMeta, setInspiredMeta] = useState<{
    sectionCount: number;
    hasMetricsTable: boolean;
    recommendedTemplates: Array<{ templateId: string; label: string; differenceAr: string }>;
  } | null>(null);

  const aiStatusQuery = trpc.aiAccess.status.useQuery(undefined, { retry: false });
  const assetsQuery = trpc.domain.asset.list.useQuery(undefined, { retry: false });
  const worksQuery = trpc.domain.work.list.useQuery(undefined, { retry: false });
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const didAutoFillSchoolRef = useRef(false);

  useEffect(() => {
    if (didAutoFillSchoolRef.current || orgsQuery.isLoading) return;
    didAutoFillSchoolRef.current = true;
    if (schoolName.trim()) return;
    const primaryOrg = Array.isArray(orgsQuery.data) ? orgsQuery.data[0] : undefined;
    const resolved = resolveAutoFillIdentity({ org: primaryOrg ?? null, current: undefined });
    if (resolved.schoolName && !hasForbiddenMinistryClaim(resolved.schoolName)) {
      setSchoolName(resolved.schoolName);
      setSchoolAutoFillSource("ملف المدرسة الموثّق في حسابك");
    }
  }, [orgsQuery.data, orgsQuery.isLoading, schoolName]);

  const extractProvenanceMutation = trpc.domain.pdfImport.extractProvenance.useMutation({
    onSuccess: res => {
      setProvenance(res);
      setConfirmedMetricIds(res.metrics.map(m => m.key));
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const prepareDraftMutation = trpc.domain.reportAssistant.prepareDraft.useMutation({
    onSuccess: res => {
      setProposal(res);
      setEditableSummary(typeof res.fields.summary === "string" ? res.fields.summary : "");
      setEditableResults(typeof res.fields.results === "string" ? res.fields.results : "");
      if (typeof res.fields.impact === "string") setImpactNote(res.fields.impact);
      setStatusMessage(
        res.manualFallback
          ? "تم تجهيز المسودة عبر المسار اليدوي المنظم — راجع الحقول ثم أكّد التطبيق."
          : "تم تجهيز مسودة التقرير بنجاح — راجعها قبل الاعتماد والحفظ.",
      );
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const inspireMutation = trpc.domain.reportAssistant.inspireTemplate.useMutation({
    onSuccess: res => {
      setProposal(res.proposal);
      setInspiredMeta(res.structuralOutline);
      setEditableSummary(typeof res.proposal.fields.summary === "string" ? res.proposal.fields.summary : "");
      setEditableResults(typeof res.proposal.fields.results === "string" ? res.proposal.fields.results : "");
      setStatusMessage(res.proposal.piiStripSummary.noticeAr);
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const fillFormMutation = trpc.domain.reportAssistant.fillSchoolForm.useMutation({
    onSuccess: res => {
      setFilledDocxResult({
        filledDocxBase64: res.filledDocxBase64,
        flaggedCells: res.flaggedCells,
        mappedCount: res.mappedFields.length,
      });
      setStatusMessage(`تمت تعبئة ${res.mappedFields.length} حقلًا داخل نموذج المدرسة مع الحفاظ على الجداول والتنسيق.`);
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const transferMutation = trpc.domain.reportAssistant.transferData.useMutation({
    onSuccess: res => {
      setProvenance(res.provenance);
      if (res.requiresConfirmation) {
        setStatusMessage(res.warningAr ?? "راجع القيم المستخرجة وأكّد النقل.");
      } else {
        setStatusMessage("تم تأكيد نقل البيانات وتحديث مسودة التقرير.");
        if (typeof res.proposedFields.results === "string") setEditableResults(res.proposedFields.results);
        if (typeof res.proposedFields.summary === "string") setEditableSummary(res.proposedFields.summary);
      }
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const applyManualDraftMutation = trpc.domain.reportAssistant.manualDraft.useMutation({
    onSuccess: res => {
      setProposal(res.proposal);
      if (res.applied && res.workItemId) {
        setAppliedWorkId(res.workItemId);
        setStatusMessage(`تم اعتماد وتطبيق المسودة في العمل (#${res.workItemId} · مراجعة ${res.savedRevision ?? 1}).`);
      }
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const createEvidenceRefMutation = trpc.domain.asset.createReference.useMutation();
  const linkEvidenceToWorkMutation = trpc.domain.asset.linkToWork.useMutation();
  const unlinkEvidenceFromWorkMutation = trpc.domain.asset.unlinkFromWork.useMutation();

  const handleLinkStandaloneReportToEvidence = async () => {
    if (!appliedWorkId) return;
    setErrorMessage(null);
    const criterionLabels: Record<string, string> = {
      "std-1": "أداء الواجبات الوظيفية",
      "std-2": "التفاعل مع المجتمع المهني",
      "std-3": "التفاعل مع أولياء الأمور",
      "std-4": "التنويع في استراتيجيات التدريس",
      "std-5": "تحسين نتائج المتعلمين",
      "std-6": "إعداد وتنفيذ خطة التعلم",
      "std-7": "توظيف تقنيات ووسائل التعلم المناسبة",
      "std-8": "تهيئة البيئة التعليمية",
      "std-9": "الإدارة الصفية",
      "std-10": "تحليل نتائج المتعلمين وتشخيص مستوياتهم",
      "std-11": "تنوع أساليب التقويم",
    };
    const criterionTitle = criterionLabels[selectedCriterionCode] ?? "شاهد أداء وظيفي";
    if (linkedCriteria.some(c => c.code === selectedCriterionCode)) {
      setStatusMessage(`التقرير مرتبط مسبقًا بمعيار «${criterionTitle}».`);
      return;
    }
    try {
      const refAsset = await createEvidenceRefMutation.mutateAsync({
        title: `${workTitle.trim() || "تقرير مستقل"} — مرتبط بمعيار: ${criterionTitle}`,
        kind: "text",
        text: [editableSummary, editableResults].filter(Boolean).join("\n\n") || (workTitle.trim() || "توثيق تقرير مستقل"),
        ownerType: "personal",
        artifactOrigin: "platform_work",
        executionDate: executionDate.trim() || undefined,
      });
      if (!refAsset?.id) {
        throw new Error("تعذر إنشاء مرجع الشاهد قبل الربط");
      }
      await linkEvidenceToWorkMutation.mutateAsync({
        workItemId: appliedWorkId,
        assetId: refAsset.id,
        role: "supporting_material",
        caption: `ربط التقرير المستقل بمعيار الأداء الوظيفي: ${criterionTitle}`,
      });
      setLinkedCriteria(prev => [...prev, { code: selectedCriterionCode, title: criterionTitle, assetId: refAsset.id }]);
      setStatusMessage(`تم ربط التقرير (#${appliedWorkId}) كشاهد أداء وظيفي تحت معيار «${criterionTitle}» بنجاح مع بقاء التقرير الأصلي مستقلًا.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "تعذر ربط التقرير بشاهد الأداء الوظيفي.");
    }
  };

  const handleUnlinkCriterionWithoutDeletingSource = async (code: string, assetId: number, title: string) => {
    if (!appliedWorkId) return;
    setErrorMessage(null);
    try {
      await unlinkEvidenceFromWorkMutation.mutateAsync({
        workItemId: appliedWorkId,
        assetId,
      });
      setLinkedCriteria(prev => prev.filter(c => c.code !== code));
      setStatusMessage(`تم فك الارتباط بمعيار «${title}» مع الإبقاء على التقرير المصدر (#${appliedWorkId}) سليمًا دون حذف.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "تعذر فك ارتباط المعيار حاليًا.");
    }
  };

  const exportXlsxMutation = trpc.domain.export.xlsx.useMutation({
    onSuccess: res => {
      triggerBase64Download(res.base64, res.mimeType, res.filename);
      setStatusMessage(`تم تصدير ملف Excel (${res.filename}) بنجاح.`);
    },
    onError: err => setErrorMessage(err.message),
  });

  const exportPptxMutation = trpc.domain.export.pptx.useMutation({
    onSuccess: res => {
      triggerBase64Download(res.base64, res.mimeType, res.filename);
      setStatusMessage(`تم تصدير العرض التقديمي (${res.filename}) بنجاح.`);
    },
    onError: err => setErrorMessage(err.message),
  });

  const identityHasForbiddenClaim =
    hasForbiddenMinistryClaim(schoolName) ||
    hasForbiddenMinistryClaim(promptText) ||
    hasForbiddenMinistryClaim(editableSummary);

  const handlePrepare = () => {
    setErrorMessage(null);
    if (identityHasForbiddenClaim) {
      setErrorMessage("لا يجوز إدراج ادعاء «معتمد من الوزارة» أو «معتمد من وزارة التعليم».");
      return;
    }

    if (intent === "inspire_template") {
      inspireMutation.mutate({
        referenceText: referenceText.trim() || promptText.trim(),
        targetTopic: promptText.trim() || undefined,
      });
      return;
    }

    if (intent === "fill_school_form") {
      if (!docxBase64) {
        setErrorMessage("أرفق ملف نموذج المدرسة بصيغة DOCX أولًا.");
        return;
      }
      fillFormMutation.mutate({
        docxBase64,
        fields: formFieldValues,
      });
      return;
    }

    if (intent === "transfer_data") {
      transferMutation.mutate({
        pdfBase64,
        snippet: pdfTextSnippet.trim() || undefined,
        workItemId: targetWorkId,
        confirmedItemIds: provenance && confirmedMetricIds.length > 0 ? confirmedMetricIds : undefined,
        overrides: metricOverrides,
        confirmApply: Boolean(provenance && confirmedMetricIds.length > 0),
      });
      return;
    }

    const effectivePrompt = promptText.trim() || workTitle.trim();
    prepareDraftMutation.mutate({
      intent,
      promptText: effectivePrompt,
      templateId: templateId || undefined,
      executionDate: executionDate || undefined,
      audience: audience || undefined,
      impactNote: impactNote || UNMEASURED_IMPACT_LABEL,
      pdfBase64,
      pdfTextSnippet: pdfTextSnippet.trim() || undefined,
      referenceReportText: referenceText.trim() || undefined,
    });
  };

  const handleConfirmApplyToWork = () => {
    setErrorMessage(null);
    if (identityHasForbiddenClaim) {
      setErrorMessage("لا يجوز حفظ عبارة «معتمد من الوزارة» أو «معتمد من وزارة التعليم» في هوية التقرير.");
      return;
    }
    const effectiveTitle = workTitle.trim() || promptText.trim().slice(0, 80) || "تقرير عمل من المساعد";
    const primaryOrg = Array.isArray(orgsQuery.data) ? orgsQuery.data[0] : undefined;
    const autoIdentity = resolveAutoFillIdentity({
      org: primaryOrg ?? null,
      current: schoolName.trim() ? { schoolName: schoolName.trim() } : undefined,
    });
    const mergedIdentity = {
      ...(schoolName.trim() ? { schoolName: schoolName.trim() } : {}),
      ...autoIdentity,
    };
    const hasIdentity = Boolean(
      mergedIdentity.schoolName ||
        mergedIdentity.reportPreparer ||
        mergedIdentity.schoolPrincipal ||
        mergedIdentity.ministryLogo ||
        mergedIdentity.schoolLogoPng,
    );
    applyManualDraftMutation.mutate({
      promptText: promptText.trim() || editableSummary.trim() || effectiveTitle,
      templateId: proposal?.templateId || templateId || undefined,
      executionDate: executionDate || undefined,
      audience: audience || undefined,
      impactNote: impactNote.trim() || UNMEASURED_IMPACT_LABEL,
      fieldsOverride: {
        ...(editableSummary.trim() ? { summary: editableSummary.trim() } : {}),
        ...(editableResults.trim() ? { results: editableResults.trim() } : {}),
        impact: impactNote.trim() || UNMEASURED_IMPACT_LABEL,
      },
      evidenceAssetIds: selectedAssetIds,
      ...(hasIdentity
        ? {
            reportIdentity: {
              version: REPORT_IDENTITY_VERSION,
              ...mergedIdentity,
            },
          }
        : {}),
      ...(targetWorkId
        ? { workItemId: targetWorkId }
        : { createWork: { title: effectiveTitle, ownerType: "personal" } }),
      confirmApply: true,
    });
  };

  const swapFirstTwoPhotos = () => {
    setSelectedAssetIds(prev => {
      if (prev.length < 2) return prev;
      const next = [...prev];
      const first = next[0]!;
      next[0] = next[1]!;
      next[1] = first;
      return next;
    });
  };

  const moveSelectedAsset = (index: number, delta: -1 | 1) => {
    setSelectedAssetIds(prev => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const tmp = next[index]!;
      next[index] = next[target]!;
      next[target] = tmp;
      return next;
    });
  };

  const isAiUnavailable = aiStatusQuery.data ? !aiStatusQuery.data.available : false;
  const assetList = assetsQuery.data ?? [];
  const reportWorks = (worksQuery.data ?? []).filter(w => w.type === "report");

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
          <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="mr-12 lg:mr-0">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-700">
                <Sparkles className="h-4 w-4" /> مساعد التقارير الذكي · الموثوق والمنفصل عن التحقق البشري
              </p>
              <h1 className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                مساعد التقارير الذكي
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-600">
                حوّل مدخلاتك أو ملفات PDF أو نموذج المدرسة إلى مسودة عربية منظمة دون اختلاق حضور أو تواريخ أو قياس أثر، مع تأكيدك الصريح قبل الحفظ.
              </p>
            </div>
            <Link
              href="/work"
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <FileText className="h-4 w-4" /> أعمالي وتقاريري
            </Link>
          </header>

          {isAiUnavailable && (
            <aside role="status" className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-bold">المسار اليدوي المنظم مفعّل</p>
                <p>
                  المساعد التلقائي غير مفعّل أو استنفد الحصة حاليًا؛ يمكنك المتابعة عبر المسار اليدوي المنظم بنفس الحقول واستخراج المصادر من PDF وحفظ العمل بالكامل.
                </p>
              </div>
            </aside>
          )}

          {/* 4-Intent Segmented Control */}
          <div className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="tablist" aria-label="نيات مساعد التقارير">
            {[
              { id: "write_from_inputs" as const, label: "اكتب تقريرًا من هذه المدخلات" },
              { id: "fill_school_form" as const, label: "عبّئ نموذج المدرسة المرفق" },
              { id: "transfer_data" as const, label: "انقل بيانات هذا التقرير لتقرير آخر" },
              { id: "inspire_template" as const, label: "استلهم قالبًا دون بيانات سابقة" },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={intent === tab.id}
                onClick={() => setIntent(tab.id)}
                className={`min-h-11 rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition ${
                  intent === tab.id
                    ? "border-teal-700 bg-teal-700 text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Input Section */}
          <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-xs font-bold text-slate-800">
                العمل المرتبط (اختياري — أو أنشئ عملًا جديدًا عند الاعتماد)
                <select
                  aria-label="العمل المرتبط"
                  value={targetWorkId ?? ""}
                  onChange={e => setTargetWorkId(Number(e.target.value) || undefined)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-normal"
                >
                  <option value="">إنشاء تقرير جديد عند الاعتماد</option>
                  {reportWorks.map(w => (
                    <option key={w.id} value={w.id}>
                      {w.title} (#{w.id})
                    </option>
                  ))}
                </select>
              </label>

              {!targetWorkId && (
                <label className="text-xs font-bold text-slate-800">
                  عنوان التقرير الجديد
                  <input
                    type="text"
                    value={workTitle}
                    onChange={e => setWorkTitle(e.target.value)}
                    placeholder="مثال: تقرير ورشة القراءة التفاعلية"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-normal"
                  />
                </label>
              )}
            </div>

            {intent === "write_from_inputs" && (
              <div className="mt-4 space-y-4">
                <label className="block text-xs font-bold text-slate-800">
                  وصف النشاط أو الخطة
                  <textarea
                    value={promptText}
                    onChange={e => setPromptText(e.target.value)}
                    rows={3}
                    placeholder="مثال: نفّذنا ورشة قراءة لطالبات الصف السادس، أو: نخطط لورشة قراءة الأسبوع القادم..."
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal"
                  />
                </label>

                <div className="grid gap-3 md:grid-cols-3">
                  <label className="text-xs font-bold text-slate-800">
                    تاريخ التنفيذ
                    <input
                      type="date"
                      dir="ltr"
                      value={executionDate}
                      onChange={e => setExecutionDate(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-normal"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-800">
                    الفئة المستهدفة
                    <input
                      type="text"
                      value={audience}
                      onChange={e => setAudience(e.target.value)}
                      placeholder="مثال: طالبات الصف السادس"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-normal"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-800">
                    اختيار القالب (اختياري)
                    <select
                      aria-label="اختيار القالب"
                      value={templateId}
                      onChange={e => setTemplateId(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal"
                    >
                      <option value="">تلقائي حسب المدخلات</option>
                      {REPORT_TEMPLATE_OPTIONS.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}

            {(intent === "write_from_inputs" || intent === "transfer_data") && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <p className="text-xs font-bold text-slate-900">
                  استيراد مستند PDF رقمي لاستخراج الأرقام والمصادر (صفحة / موضع / نص حرفي)
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100">
                    <UploadCloud className="h-4 w-4 text-teal-700" />
                    رفع ملف PDF
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      className="sr-only"
                      onChange={async e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const b64 = await fileToBase64(file);
                          setPdfBase64(b64);
                          extractProvenanceMutation.mutate({
                            pdfBase64: b64,
                            fileSizeBytes: file.size,
                            fileName: file.name,
                          });
                        } catch (err) {
                          setErrorMessage(err instanceof Error ? err.message : "تعذرت قراءة PDF");
                        }
                      }}
                    />
                  </label>

                  <input
                    type="text"
                    value={pdfTextSnippet}
                    onChange={e => setPdfTextSnippet(e.target.value)}
                    placeholder="أو الصق سطرًا من سجل الحضور (مثال: حضر 8 من أصل 12 طالباً)"
                    className="w-full min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:min-w-[260px]"
                  />

                  {pdfTextSnippet.trim() && (
                    <button
                      type="button"
                      onClick={() => extractProvenanceMutation.mutate({ snippet: pdfTextSnippet.trim() })}
                      className="min-h-11 rounded-xl border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900"
                    >
                      فحص النص والمصادر
                    </button>
                  )}
                </div>

                {provenance && (
                  <div className="rounded-xl border border-teal-200 bg-white p-3 text-xs space-y-2">
                    <p className="font-bold text-slate-900">
                      مقاطع نصية مستخرجة (textRuns): {provenance.textRuns} · عدد الصفحات: {provenance.pageCount}
                    </p>
                    {provenance.requiresOcrFallback && (
                      <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 font-bold text-amber-950">
                        تنبيه: الملف المرفق مصوّر ولا يحتوي على طبقة نصية (textRuns = 0). أدخل الأرقام يدويًا ولن يتم تخمين أي قيمة.
                      </p>
                    )}
                    {provenance.conflicts.length > 0 && (
                      <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-900">
                        <p className="font-bold">تعارض أرقام بين الصفحات — حدد القيمة المعتمدة:</p>
                        {provenance.conflicts.map(c => (
                          <div key={c.key} className="mt-1 space-y-1">
                            {c.values.map((v, idx) => (
                              <p key={idx}>
                                صفحة {v.provenance.page}: {v.formattedValue} — «{v.provenance.rawSnippet}»
                              </p>
                            ))}
                            <input
                              type="text"
                              value={metricOverrides[c.key] ?? ""}
                              onChange={e => setMetricOverrides(prev => ({ ...prev, [c.key]: e.target.value }))}
                              placeholder={`القيمة المعتمدة لـ ${c.label}...`}
                              className="mt-1 w-full rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {provenance.metrics.map(m => (
                      <label key={m.key} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={confirmedMetricIds.includes(m.key)}
                          onChange={e =>
                            setConfirmedMetricIds(prev =>
                              e.target.checked ? [...prev, m.key] : prev.filter(id => id !== m.key),
                            )
                          }
                          className="mt-1 h-4 w-4 accent-teal-700"
                        />
                        <span>
                          <strong className="block text-slate-950">{m.label}: {m.formattedValue}</strong>
                          <span className="text-[11px] text-slate-600">
                            صفحة {m.provenance.page} · ({m.provenance.x}, {m.provenance.y}) · «{m.provenance.rawSnippet}»
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            {intent === "fill_school_form" && (
              <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100">
                  <UploadCloud className="h-4 w-4 text-teal-700" />
                  رفع نموذج المدرسة (DOCX)
                  <input
                    type="file"
                    accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="sr-only"
                    onChange={async e => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setDocxBase64(await fileToBase64(file));
                    }}
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    value={formFieldValues.subject ?? ""}
                    onChange={e => setFormFieldValues(prev => ({ ...prev, subject: e.target.value }))}
                    placeholder="الموضوع / اسم البرنامج"
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                  <input
                    type="date"
                    dir="ltr"
                    value={formFieldValues.executionDate ?? ""}
                    onChange={e => setFormFieldValues(prev => ({ ...prev, executionDate: e.target.value }))}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={formFieldValues.summary ?? ""}
                    onChange={e => setFormFieldValues(prev => ({ ...prev, summary: e.target.value }))}
                    placeholder="ملخص التنفيذ"
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                </div>
                {filledDocxResult && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs space-y-2">
                    <p className="font-bold text-emerald-950">تمت تعبئة {filledDocxResult.mappedCount} حقول في نموذج المدرسة.</p>
                    {filledDocxResult.flaggedCells.map((f, i) => (
                      <p key={i} className="text-amber-900">{f}</p>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        triggerBase64Download(
                          filledDocxResult.filledDocxBase64,
                          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                          "school-form-filled.docx",
                        )
                      }
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white"
                    >
                      <Download className="h-4 w-4" /> تنزيل نموذج المدرسة المعبأ (DOCX)
                    </button>
                  </div>
                )}
              </div>
            )}

            {intent === "inspire_template" && (
              <div className="mt-4 space-y-3">
                <label className="block text-xs font-bold text-slate-800">
                  نص التقرير المرجعي للاستلهام الهيكلي (تُجرَّد أسماء المدرسة والطلاب والتوقيعات تلقائيًا)
                  <textarea
                    value={referenceText}
                    onChange={e => setReferenceText(e.target.value)}
                    rows={4}
                    placeholder="مثال: تقرير من مدرسة الرواد السابقة، الطالبة رهف السالم..."
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-normal"
                  />
                </label>
                <label className="block text-xs font-bold text-slate-800">
                  موضوع عملك الجديد
                  <input
                    type="text"
                    value={promptText}
                    onChange={e => setPromptText(e.target.value)}
                    placeholder="مثال: ورشة قراءة"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-normal"
                  />
                </label>
              </div>
            )}

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={
                  prepareDraftMutation.isPending ||
                  inspireMutation.isPending ||
                  fillFormMutation.isPending ||
                  transferMutation.isPending
                }
                onClick={handlePrepare}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
              >
                {(prepareDraftMutation.isPending ||
                  inspireMutation.isPending ||
                  fillFormMutation.isPending ||
                  transferMutation.isPending) && <Loader2 className="h-4 w-4 animate-spin" />}
                {intent === "transfer_data" ? "فحص وتأكيد نقل البيانات" : "تجهيز المسودة للمراجعة"}
              </button>
            </div>
          </section>

          {errorMessage && (
            <div role="alert" className="mt-4 flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-800">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div role="status" className="mt-4 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {statusMessage}
            </div>
          )}

          {/* Staging Draft Preview, PII Strip Report, Photo Swap & Confirmation */}
          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-label="معاينة المسودة وتأكيد التطبيق">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-slate-950">المسودة المبدئية القابلة للتحرير قبل الحفظ</h2>
                {proposal && (
                  <p className="mt-1 text-xs text-slate-600">
                    القالب المختار: <strong>{proposal.templateLabel}</strong> ({proposal.documentKind === "workshop_plan" ? "خطة عمل" : "تقرير تنفيذ"}) · {proposal.rationaleAr}
                  </p>
                )}
                {schoolAutoFillSource && schoolName.trim() && (
                  <p className="mt-1 text-[11px] font-medium text-teal-700" data-testid="school-source-attribution">
                    المدرسة المعبّأة: {schoolName} · المصدر: {schoolAutoFillSource}
                  </p>
                )}
                {proposal?.needsClarification && proposal.clarificationOptions && proposal.clarificationOptions.length > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="clarification-options-box">
                    <p className="font-bold">{proposal.clarificationQuestionAr}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {proposal.clarificationOptions.map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setTemplateId(opt.id);
                            prepareDraftMutation.mutate({
                              intent,
                              promptText: promptText.trim() || workTitle.trim(),
                              templateId: opt.id,
                              executionDate: executionDate || undefined,
                              audience: audience || undefined,
                              impactNote: impactNote || UNMEASURED_IMPACT_LABEL,
                            });
                          }}
                          className="min-h-10 rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-bold text-amber-950 hover:bg-amber-100"
                        >
                          {opt.labelAr}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              {proposal && (
                <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
                  {proposal.manualFallback ? "المسار اليدوي المنظم" : "صياغة مساعدة"}
                </span>
              )}
            </div>

            {proposal?.piiStripSummary && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800">
                <strong>حماية الخصوصية وتجريد البيانات السابقة:</strong> {proposal.piiStripSummary.noticeAr}
              </div>
            )}

            {inspiredMeta && (
              <div className="mt-3 rounded-xl border border-teal-100 bg-teal-50/50 p-3 text-xs text-slate-800">
                <p className="font-bold">البنية المستخلصة: {inspiredMeta.sectionCount} أقسام {inspiredMeta.hasMetricsTable ? "· يحتوي جدول مؤشرات" : ""}</p>
                <ul className="mt-1.5 space-y-1">
                  {inspiredMeta.recommendedTemplates.map(t => (
                    <li key={t.templateId}>
                      <strong>{t.label}:</strong> {t.differenceAr}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {proposal && proposal.missingQuestions.length > 0 && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-bold">حقول تحتاج تأكيدك:</p>
                <ul className="mt-1 list-disc pr-5">
                  {proposal.missingQuestions.map(q => (
                    <li key={q.key}>{q.labelAr}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <label className="text-xs font-bold text-slate-800">
                ملخص التقرير / المقدمة
                <textarea
                  value={editableSummary}
                  onChange={e => setEditableSummary(e.target.value)}
                  rows={4}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="text-xs font-bold text-slate-800">
                النتائج والأرقام الموثقة
                <textarea
                  value={editableResults}
                  onChange={e => setEditableResults(e.target.value)}
                  rows={4}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="text-xs font-bold text-slate-800">
                قياس الأثر (يبقى «لم يُقَس» ما لم يُقَس فعليًا)
                <input
                  type="text"
                  value={impactNote}
                  onChange={e => setImpactNote(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-normal"
                />
              </label>
              <label className="text-xs font-bold text-slate-800">
                اسم المدرسة في الهوية (اختياري — يُمنع ادعاء الاعتماد الوزاري)
                <input
                  type="text"
                  value={schoolName}
                  onChange={e => setSchoolName(e.target.value)}
                  placeholder="مثال: الابتدائية الخامسة عشرة"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-normal"
                />
              </label>
            </div>

            {proposal?.documentCreationDate && (
              <div
                data-testid="assistant-date-separation-bar"
                className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
              >
                <span>
                  <strong>تاريخ إنشاء الوثيقة:</strong> {proposal.documentCreationDate}
                </span>
                <span>•</span>
                <span>
                  <strong>تاريخ تنفيذ النشاط:</strong>{" "}
                  {executionDate.trim() ? executionDate.trim() : "غير محدد بعد (يُدخل يدويًا دون افتراض)"}
                </span>
              </div>
            )}

            {identityHasForbiddenClaim && (
              <p role="alert" className="mt-3 text-xs font-bold text-red-700">
                لا يجوز إدراج عبارة «معتمد من الوزارة» أو «معتمد من وزارة التعليم».
              </p>
            )}

            {/* Photo selection & swap/reorder */}
            <div className="mt-5 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">صور وشواهد مرفقة في التقرير ({selectedAssetIds.length})</p>
                {selectedAssetIds.length >= 2 && (
                  <button
                    type="button"
                    onClick={swapFirstTwoPhotos}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" /> تبديل موضع الصورتين
                  </button>
                )}
              </div>

              {assetList.length > 0 && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {assetList.map(asset => {
                    const checked = selectedAssetIds.includes(asset.id);
                    return (
                      <label
                        key={asset.id}
                        className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                          checked ? "border-teal-600 bg-teal-50 font-bold" : "border-slate-200 bg-white"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedAssetIds(prev =>
                              prev.includes(asset.id) ? prev.filter(id => id !== asset.id) : [...prev, asset.id],
                            )
                          }
                          className="h-4 w-4 accent-teal-700"
                        />
                        <span className="truncate">{asset.title}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              {selectedAssetIds.length > 0 && (
                <ol className="mt-3 space-y-1.5">
                  {selectedAssetIds.map((id, idx) => {
                    const asset = assetList.find(a => a.id === id);
                    return (
                      <li key={id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                        <span>{idx + 1}. {asset?.title ?? `أصل #${id}`}</span>
                        <span className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            aria-label="تحريك للأعلى"
                            onClick={() => moveSelectedAsset(idx, -1)}
                            className="rounded border border-slate-200 bg-white p-1 disabled:opacity-40"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === selectedAssetIds.length - 1}
                            aria-label="تحريك للأسفل"
                            onClick={() => moveSelectedAsset(idx, 1)}
                            className="rounded border border-slate-200 bg-white p-1 disabled:opacity-40"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {/* Confirmation & Export Actions */}
            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                disabled={applyManualDraftMutation.isPending || identityHasForbiddenClaim}
                onClick={handleConfirmApplyToWork}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {applyManualDraftMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                اعتماد وتطبيق في مسودة العمل
              </button>

              {appliedWorkId && (
                <>
                  <button
                    type="button"
                    onClick={() => setLocation(`/work/${appliedWorkId}/report`)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800"
                  >
                    فتح محرر التقرير (#{appliedWorkId})
                  </button>
                  <div
                    data-testid="assistant-link-to-evidence-panel"
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2"
                  >
                    <select
                      aria-label="اختيار معيار الأداء الوظيفي للربط"
                      value={selectedCriterionCode}
                      onChange={e => setSelectedCriterionCode(e.target.value)}
                      className="min-h-11 rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800"
                    >
                      <option value="std-1">معيار 1: أداء الواجبات الوظيفية</option>
                      <option value="std-2">معيار 2: التفاعل مع المجتمع المهني</option>
                      <option value="std-3">معيار 3: التفاعل مع أولياء الأمور</option>
                      <option value="std-4">معيار 4: التنويع في استراتيجيات التدريس</option>
                      <option value="std-5">معيار 5: تحسين نتائج المتعلمين</option>
                      <option value="std-6">معيار 6: إعداد وتنفيذ خطة التعلم</option>
                      <option value="std-7">معيار 7: توظيف تقنيات ووسائل التعلم</option>
                      <option value="std-8">معيار 8: تهيئة البيئة التعليمية</option>
                      <option value="std-9">معيار 9: الإدارة الصفية</option>
                      <option value="std-10">معيار 10: تحليل نتائج المتعلمين</option>
                      <option value="std-11">معيار 11: تنوع أساليب التقويم</option>
                    </select>
                    <button
                      type="button"
                      data-testid="assistant-link-to-evidence-btn"
                      disabled={createEvidenceRefMutation.isPending || linkEvidenceToWorkMutation.isPending}
                      onClick={() => void handleLinkStandaloneReportToEvidence()}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {(createEvidenceRefMutation.isPending || linkEvidenceToWorkMutation.isPending) ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                      {linkedCriterionDone ? "تم الربط بشاهد الأداء ✓" : "ربط بشاهد أداء وظيفي"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLocation(`/performance-evidence?workId=${appliedWorkId}`)}
                      className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
                    >
                      فتح في شواهد الأداء
                    </button>
                    {linkedCriteria.length > 0 && (
                      <div data-testid="linked-criteria-list" className="flex w-full flex-wrap gap-1.5 pt-1">
                        {linkedCriteria.map(item => (
                          <span
                            key={item.code}
                            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-900"
                          >
                            <span>{item.title}</span>
                            <button
                              type="button"
                              data-testid={`unlink-criterion-${item.code}`}
                              disabled={unlinkEvidenceFromWorkMutation.isPending}
                              onClick={() => void handleUnlinkCriterionWithoutDeletingSource(item.code, item.assetId, item.title)}
                              className="rounded px-1 text-rose-700 hover:bg-rose-50"
                              title="فك الارتباط دون حذف التقرير الأصلي"
                            >
                              فك الارتباط
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              <button
                type="button"
                disabled={exportXlsxMutation.isPending}
                onClick={() =>
                  exportXlsxMutation.mutate({
                    title: workTitle.trim() || "بيانات-التقرير",
                    kind: "report-metrics",
                    columns: [
                      { header: "البند", key: "label", width: 28 },
                      { header: "القيمة", key: "value", width: 52 },
                    ],
                    rows: [
                      { label: "الملخص", value: editableSummary || "—" },
                      { label: "النتائج", value: editableResults || "—" },
                      { label: "قياس الأثر", value: impactNote || UNMEASURED_IMPACT_LABEL },
                    ],
                  })
                }
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                تصدير Excel (XLSX)
              </button>

              <button
                type="button"
                disabled={exportPptxMutation.isPending}
                onClick={() =>
                  exportPptxMutation.mutate({
                    title: workTitle.trim() || "عرض التقرير",
                    subtitle: proposal?.templateLabel || "تقرير عمل",
                    schoolName: schoolName.trim() || undefined,
                    slides: [
                      { title: "الملخص", bullets: (editableSummary || "—").split(/\r?\n/).filter(Boolean) },
                      { title: "النتائج وقياس الأثر", bullets: [editableResults || "—", `قياس الأثر: ${impactNote || UNMEASURED_IMPACT_LABEL}`] },
                    ],
                  })
                }
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                <Presentation className="h-4 w-4 text-amber-700" />
                تصدير عرض (PPTX)
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

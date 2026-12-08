import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  Link2,
  Loader2,
  Recycle,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { TEACHER_PERFORMANCE_MODEL } from "@shared/teacher-performance-model";
import type { OfficialStandardPackId } from "@shared/saudi-standards-packs";
import type { SmartEvidenceSuggestion } from "@shared/report-assistant";
import PrivateEvidenceUpload from "./PrivateEvidenceUpload";

type WizardPath = "create_supporting_material" | "suggest" | "attach_new" | "reuse_existing";

type StandardRowOption = {
  standardVersionId: number;
  standardKey: string;
  title: string;
};

type AssetOption = {
  id: number;
  title: string;
  kind: string;
  ownerType?: "personal" | "organization";
  ownerOrganizationId?: number | null;
};

export default function SmartEvidenceWizard({
  packId,
  standards,
  assets,
  initialStandardVersionId,
  workItemId,
  onClose,
}: {
  packId: OfficialStandardPackId;
  standards: StandardRowOption[];
  assets: AssetOption[];
  initialStandardVersionId?: number;
  workItemId?: number;
  onClose?: () => void;
}) {
  const utils = trpc.useUtils();
  const [selectedStandardId, setSelectedStandardId] = useState<number>(
    initialStandardVersionId ?? standards[0]?.standardVersionId ?? 0,
  );
  const [contextText, setContextText] = useState("");
  const [activePath, setActivePath] = useState<WizardPath>("suggest");
  const [suggestion, setSuggestion] = useState<SmartEvidenceSuggestion | null>(null);
  const [suggestionRejected, setSuggestionRejected] = useState(false);

  // Path A: Supporting material (future worksheet / plan)
  const [supportingTitle, setSupportingTitle] = useState("");
  const [supportingContent, setSupportingContent] = useState("");

  // Path C: New link or file upload
  const [attachKind, setAttachKind] = useState<"file" | "url">("url");
  const [urlTitle, setUrlTitle] = useState("");
  const [urlValue, setUrlValue] = useState("");
  const [urlCheckResult, setUrlCheckResult] = useState<{
    valid: boolean;
    reachable: boolean;
    warningAr?: string;
  } | null>(null);

  // Path D / Manual fallback: Existing or reusable asset
  const [selectedAssetId, setSelectedAssetId] = useState<number | undefined>();
  const [role, setRole] = useState<"execution_proof" | "supporting_material">("execution_proof");
  const [observedAt, setObservedAt] = useState("");
  const [rationaleAr, setRationaleAr] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const reusableQuery = trpc.shareGrant.listReusableForPersonal.useQuery(undefined, { retry: false });
  const selectedStandard = useMemo(
    () => standards.find(s => s.standardVersionId === selectedStandardId) ?? standards[0],
    [selectedStandardId, standards],
  );

  const suggestMutation = trpc.domain.smartEvidence.suggest.useMutation({
    onSuccess: res => {
      setSuggestion(res);
      setSuggestionRejected(false);
      setRationaleAr(res.rationaleAr);
      setRole(res.role);
      setErrorMessage(null);
    },
    onError: err => setErrorMessage(err.message),
  });

  const supportingMutation = trpc.domain.smartEvidence.createSupportingMaterial.useMutation({
    onSuccess: async res => {
      setStatusMessage(
        `تم إنشاء المادة المساندة «${res.asset.title}» (${res.role}) دون احتسابها إثبات تنفيذ أو رفع التغطية قبل التطبيق الفعلي.`,
      );
      setErrorMessage(null);
      await Promise.all([
        utils.domain.asset.list.invalidate(),
        utils.domain.standards.coverageMatrix.invalidate(),
      ]);
    },
    onError: err => setErrorMessage(err.message),
  });

  const checkUrlMutation = trpc.domain.smartEvidence.checkUrl.useMutation({
    onSuccess: res => {
      setUrlCheckResult(res);
      setErrorMessage(res.reachable ? null : (res.warningAr ?? "تعذر الوصول إلى الرابط"));
    },
    onError: err => {
      setUrlCheckResult({ valid: false, reachable: false, warningAr: err.message });
      setErrorMessage(err.message);
    },
  });

  const createRefMutation = trpc.domain.asset.createReference.useMutation({
    onSuccess: async asset => {
      if (!asset) return;
      setSelectedAssetId(asset.id);
      setStatusMessage(`تمت إضافة الرابط «${asset.title}» ويمكنك الآن ربطه بالمعيار.`);
      await utils.domain.asset.list.invalidate();
    },
    onError: err => setErrorMessage(err.message),
  });

  const commitLinkMutation = trpc.domain.smartEvidence.commitLink.useMutation({
    onSuccess: async res => {
      setStatusMessage(
        res.role === "supporting_material"
          ? "تم تسجيل الشاهد كمادة مساندة فقط دون احتسابها إثبات تنفيذ أو رفع تغطية المعايير حتى إرفاق شاهد تنفيذي."
          : "تم ربط الشاهد بالمعيار بحالة «بانتظار التحقق البشري» (BR01).",
      );
      setErrorMessage(null);
      await Promise.all([
        utils.domain.standards.coverageMatrix.invalidate(),
        utils.domain.standards.listForAsset.invalidate(),
      ]);
    },
    onError: err => setErrorMessage(err.message),
  });

  const rejectManualMutation = trpc.domain.smartEvidence.rejectAndAttachManual.useMutation({
    onSuccess: async res => {
      setStatusMessage(
        res.role === "supporting_material"
          ? "تم رفض الاقتراح الآلي وتسجيل الأصل المختار كمادة مساندة فقط دون رفع تغطية المعايير."
          : "تم رفض الاقتراح الآلي وربط الشاهد الذي اخترته يدويًا (بانتظار التحقق البشري).",
      );
      setErrorMessage(null);
      await Promise.all([
        utils.domain.standards.coverageMatrix.invalidate(),
        utils.domain.standards.listForAsset.invalidate(),
      ]);
    },
    onError: err => setErrorMessage(err.message),
  });

  const reusableAssetsList = useMemo(() => {
    const owned = assets.map(a => ({
      id: a.id,
      label: `${a.title} (${a.kind === "file" ? "ملف" : a.kind === "link" ? "رابط" : "نص"})`,
    }));
    const granted = (reusableQuery.data ?? [])
      .filter(g => !assets.some(a => a.id === g.assetId))
      .map(g => ({
        id: g.assetId,
        label: `${g.title} (منقول بإذن المدرسة · منزوع بيانات الطلاب)`,
      }));
    return [...owned, ...granted];
  }, [assets, reusableQuery.data]);

  const handleRequestSuggest = () => {
    if (!selectedStandard || contextText.trim().length < 2) {
      setErrorMessage("اختر المعيار وأدخل وصف السياق التعليمي أولًا.");
      return;
    }
    suggestMutation.mutate({
      contextText: contextText.trim(),
      standardVersionId: selectedStandard.standardVersionId,
      standardKey: selectedStandard.standardKey,
      packId: packId === TEACHER_PERFORMANCE_MODEL.packId ? packId : undefined,
      observedAt: observedAt ? new Date(observedAt) : null,
      hasExecutionFile: activePath === "attach_new" || Boolean(selectedAssetId),
    });
  };

  const handleCheckAndAddUrl = async () => {
    setErrorMessage(null);
    const check = await checkUrlMutation.mutateAsync({ url: urlValue.trim() });
    if (!check.reachable) return;
    await createRefMutation.mutateAsync({
      title: urlTitle.trim() || "رابط شاهد تعليمي",
      kind: "link",
      externalUrl: check.normalizedUrl,
      ownerType: "personal",
    });
  };

  const handleCommitLink = () => {
    if (!selectedAssetId || !selectedStandard) {
      setErrorMessage("اختر شاهدًا ومعيارًا لإتمام الربط.");
      return;
    }
    if (suggestionRejected) {
      rejectManualMutation.mutate({
        rejectedStandardVersionId: suggestion?.standardVersionId || selectedStandard.standardVersionId,
        rejectionReason: "اختار المعلم شاهدًا بديلًا يدويًا",
        assetId: selectedAssetId,
        standardVersionId: selectedStandard.standardVersionId,
        workItemId,
        role,
        observedAt: observedAt ? new Date(observedAt) : null,
        note: rationaleAr.trim() || undefined,
      });
      return;
    }
    commitLinkMutation.mutate({
      assetId: selectedAssetId,
      standardVersionId: selectedStandard.standardVersionId,
      standardKey: selectedStandard.standardKey,
      workItemId,
      role,
      observedAt: observedAt ? new Date(observedAt) : null,
      note: rationaleAr.trim() || undefined,
    });
  };

  return (
    <section
      aria-label="معالج أنشئ شاهداً ذكياً"
      className="mt-5 rounded-2xl border-2 border-teal-200 bg-teal-50/40 p-5 shadow-sm"
      dir="rtl"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-800">
            <Sparkles className="h-4 w-4" /> أنشئ شاهدًا ذكيًا (4 مسارات واضحة)
          </p>
          <h3 className="mt-1 text-base font-black text-slate-950">
            ربط أو تجهيز الشاهد دون اختلاق تنفيذ أو تواريخ
          </h3>
          <p className="mt-1 text-xs leading-6 text-slate-600">
            اختر البند المعياري ثم حدد المسار المناسب: مادة مساندة، أو اقتراح من السياق، أو رفع/رابط جديد، أو استدعاء أصل محفوظ.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق معالج الشاهد الذكي"
            className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Step 1: Standard & Context */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-bold text-slate-800">
          1. البند أو المعيار السعودي
          <select
            aria-label="اختيار البند أو المعيار السعودي"
            value={selectedStandard?.standardVersionId ?? ""}
            onChange={e => setSelectedStandardId(Number(e.target.value))}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-normal"
          >
            {standards.map(s => (
              <option key={s.standardVersionId} value={s.standardVersionId}>
                {s.standardKey} — {s.title}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-bold text-slate-800">
          2. السياق التعليمي (ماذا نُفّذ أو سيُطبّق؟)
          <input
            type="text"
            value={contextText}
            onChange={e => setContextText(e.target.value)}
            placeholder="مثال: نشاط التعلم التعاوني 6/أ أو لا توجد لدي صور بعد"
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-normal"
          />
        </label>
      </div>

      {/* Step 2: Explicit 4-Path Choice */}
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="tablist" aria-label="مسارات إنشاء الشاهد">
        <button
          type="button"
          role="tab"
          aria-selected={activePath === "create_supporting_material"}
          onClick={() => setActivePath("create_supporting_material")}
          className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition ${
            activePath === "create_supporting_material"
              ? "border-teal-700 bg-teal-700 text-white"
              : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          <FilePlus2 className="h-4 w-4 shrink-0" />
          مادة مساندة ستُطبّق لاحقًا
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activePath === "suggest"}
          onClick={() => setActivePath("suggest")}
          className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition ${
            activePath === "suggest"
              ? "border-teal-700 bg-teal-700 text-white"
              : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          اقتراح دليل ومبرر وصفي
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activePath === "attach_new"}
          onClick={() => setActivePath("attach_new")}
          className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition ${
            activePath === "attach_new"
              ? "border-teal-700 bg-teal-700 text-white"
              : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          <UploadCloud className="h-4 w-4 shrink-0" />
          إرفاق ملف جديد أو رابط
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activePath === "reuse_existing"}
          onClick={() => setActivePath("reuse_existing")}
          className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition ${
            activePath === "reuse_existing"
              ? "border-teal-700 bg-teal-700 text-white"
              : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          <Recycle className="h-4 w-4 shrink-0" />
          استدعاء أصل موجود في سيرس
        </button>
      </div>

      {/* Path Panels */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
        {activePath === "create_supporting_material" && (
          <div className="space-y-3">
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              تنبيه الصدق التوثيقي: تُحفظ المادة المساندة (مثل ورقة عمل ستُطبّق لاحقًا) كـ «مادة مساندة» بدون تاريخ تنفيذ ولا ترفع نسبة تغطية الشواهد حتى يتم التطبيق الفعلي.
            </p>
            <input
              type="text"
              value={supportingTitle}
              onChange={e => setSupportingTitle(e.target.value)}
              placeholder="عنوان المادة المساندة (مثال: ورقة عمل كسور 6/أ)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <textarea
              value={supportingContent}
              onChange={e => setSupportingContent(e.target.value)}
              rows={3}
              placeholder="محتوى أو وصف ورقة العمل / الخطة المعدّة للتطبيق..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button
              type="button"
              disabled={supportingMutation.isPending || supportingTitle.trim().length < 2 || supportingContent.trim().length < 2}
              onClick={() =>
                supportingMutation.mutate({
                  title: supportingTitle.trim(),
                  content: supportingContent.trim(),
                  workItemId,
                  ownerType: "personal",
                  standardKey: selectedStandard?.standardKey,
                })
              }
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {supportingMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              حفظ كمادة مساندة (غير تنفيذية)
            </button>
          </div>
        )}

        {activePath === "suggest" && (
          <div className="space-y-3">
            <button
              type="button"
              disabled={suggestMutation.isPending}
              onClick={handleRequestSuggest}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {suggestMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              تحليل السياق واقتراح الصياغة
            </button>

            {suggestion && (
              <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-teal-950">
                    تصنيف مقترح: {suggestion.canProveExecution ? "إثبات تنفيذ" : "مادة مساندة (لا تثبت التنفيذ بعد)"}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700">
                    {suggestion.standardKey}
                  </span>
                </div>
                {suggestion.missingParts.length > 0 && (
                  <ul className="list-disc pr-5 text-amber-900">
                    {suggestion.missingParts.map((m, idx) => (
                      <li key={idx}>{m}</li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSuggestionRejected(false);
                      setActivePath("reuse_existing");
                    }}
                    className="min-h-9 rounded-lg bg-teal-700 px-3 py-1.5 font-bold text-white hover:bg-teal-800"
                  >
                    اعتماد التوصية واختيار الأصل
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSuggestionRejected(true);
                      setActivePath("reuse_existing");
                    }}
                    className="min-h-9 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-bold text-amber-950 hover:bg-amber-50"
                  >
                    رفض الاقتراح واختيار أصل آخر يدويًا
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {activePath === "attach_new" && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <button
                type="button"
                aria-pressed={attachKind === "url"}
                onClick={() => setAttachKind("url")}
                className={`min-h-10 rounded-lg border px-3 py-1.5 text-xs font-bold ${
                  attachKind === "url" ? "border-teal-700 bg-teal-50 text-teal-900" : "border-slate-200 text-slate-700"
                }`}
              >
                <Link2 className="ml-1 inline h-3.5 w-3.5" /> فحص وإضافة رابط
              </button>
              <button
                type="button"
                aria-pressed={attachKind === "file"}
                onClick={() => setAttachKind("file")}
                className={`min-h-10 rounded-lg border px-3 py-1.5 text-xs font-bold ${
                  attachKind === "file" ? "border-teal-700 bg-teal-50 text-teal-900" : "border-slate-200 text-slate-700"
                }`}
              >
                <UploadCloud className="ml-1 inline h-3.5 w-3.5" /> رفع ملف جديد (PDF / صورة)
              </button>
            </div>

            {attachKind === "url" ? (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={urlTitle}
                  onChange={e => setUrlTitle(e.target.value)}
                  placeholder="عنوان الشاهد (اختياري)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={urlValue}
                  onChange={e => setUrlValue(e.target.value)}
                  placeholder="https://example.edu.sa/evidence"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={checkUrlMutation.isPending || createRefMutation.isPending || !urlValue.trim()}
                  onClick={() => void handleCheckAndAddUrl()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {(checkUrlMutation.isPending || createRefMutation.isPending) && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  فحص الرابط وإضافته للمكتبة
                </button>
                {urlCheckResult && !urlCheckResult.reachable && (
                  <p role="alert" className="text-xs font-semibold text-red-700">
                    {urlCheckResult.warningAr ?? "الرابط غير قابل للوصول"}
                  </p>
                )}
              </div>
            ) : (
              <PrivateEvidenceUpload />
            )}
          </div>
        )}

        {(activePath === "reuse_existing" || activePath === "attach_new") && (
          <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            <label className="block text-xs font-bold text-slate-800">
              الأصل المختار للربط (من مكتبتك أو الأصول المأذونة من المدرسة)
              <select
                aria-label="الأصل المختار للربط"
                value={selectedAssetId ?? ""}
                onChange={e => setSelectedAssetId(Number(e.target.value) || undefined)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-normal"
              >
                <option value="">اختر شاهدًا...</option>
                {reusableAssetsList.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-bold text-slate-800">
                الدور التوثيقي
                <select
                  aria-label="الدور التوثيقي للشاهد"
                  value={role}
                  onChange={e => setRole(e.target.value as "execution_proof" | "supporting_material")}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal"
                >
                  <option value="execution_proof">إثبات تنفيذ</option>
                  <option value="supporting_material">مادة مساندة</option>
                </select>
              </label>

              <label className="text-xs font-bold text-slate-800">
                تاريخ التنفيذ الفعلي (اختياري)
                <input
                  type="date"
                  dir="ltr"
                  disabled={role === "supporting_material"}
                  value={role === "supporting_material" ? "" : observedAt}
                  onChange={e => setObservedAt(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal disabled:bg-slate-100 disabled:text-slate-400"
                />
              </label>
            </div>
            {role === "supporting_material" && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                المادة المساندة لا تُحتسب ضمن تغطية الشواهد التنفيذية ولا يُسجّل لها تاريخ تنفيذ حتى يتم التطبيق الفعلي.
              </p>
            )}

            <label className="block text-xs font-bold text-slate-800">
              مبرر الارتباط بالمعيار (قابل للتحرير — يظل بحالة بانتظار التحقق البشري)
              <textarea
                value={rationaleAr}
                onChange={e => setRationaleAr(e.target.value)}
                rows={3}
                placeholder="اشرح كيف يدعم هذا الشاهد المعيار المحدد دون اختلاق نتائج..."
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-normal"
              />
            </label>

            <button
              type="button"
              disabled={!selectedAssetId || commitLinkMutation.isPending || rejectManualMutation.isPending}
              onClick={handleCommitLink}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {(commitLinkMutation.isPending || rejectManualMutation.isPending) && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {suggestionRejected ? "تأكيد الرفض وربط الأصل المختار يدويًا" : "اعتماد الربط بالمعيار (بانتظار التحقق البشري)"}
            </button>
          </div>
        )}
      </div>

      {statusMessage && (
        <p role="status" className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p role="alert" className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {errorMessage}
        </p>
      )}
    </section>
  );
}

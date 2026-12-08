import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useLocation, useRoute } from "wouter";
import {
  ArrowRight,
  CloudUpload,
  FileDown,
  FileText,
  ImagePlus,
  Layers,
  Loader2,
  Palette,
  Printer,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import AppSidebar from "@/components/AppSidebar";
import { aiFailureMessage } from "@/lib/ai-feedback";
import { usePreviewScale } from "@/hooks/usePreviewScale";
import OfficialA4Document, {
  printOfficialA4Document,
  type OfficialA4DocumentData,
  type OfficialA4PhotoItem,
} from "@/components/OfficialA4Document";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { toMutableFieldDefinitions } from "@/lib/tool-draft-storage";
import { REPORT_TEMPLATE_DEFINITIONS } from "@shared/report-projection";
import {
  getOfficialFormBySlug,
  OFFICIAL_A4_THEMES,
  OFFICIAL_FORM_CATEGORIES,
  OFFICIAL_FORM_ROLES,
  OFFICIAL_FORMS_CATALOG,
  type OfficialA4ThemeId,
  type OfficialFormCategory,
  type OfficialFormDefinition,
  type OfficialFormRole,
  type OfficialFormSigner,
} from "@shared/official-forms-catalog";

async function compressImageLocally(file: File, maxDimension = 1200, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذر قراءة الصورة"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("صيغة الصورة غير مدعومة"));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("تعذر تهيئة ضغط الصورة"));
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function downloadBase64File(base64: string, filename: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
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

export default function OfficialFormsStudioPage() {
  const { isAuthenticated } = useAuth();
  const [location, navigate] = useLocation();
  const [matchedSlug, slugParams] = useRoute("/forms/:slug");

  const activeForm: OfficialFormDefinition | undefined = matchedSlug && slugParams?.slug
    ? getOfficialFormBySlug(slugParams.slug)
    : undefined;

  // Library filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRole, setSelectedRole] = useState<OfficialFormRole | "all">("all");
  const [selectedCategory, setSelectedCategory] = useState<OfficialFormCategory | "all">("all");

  // Editor state
  const [themeId, setThemeId] = useState<OfficialA4ThemeId>("moe-teal");
  const [educationDepartment, setEducationDepartment] = useState("الإدارة العامة للتعليم");
  const [schoolName, setSchoolName] = useState("المدرسة النموذجية");
  const [hijriDate, setHijriDate] = useState("1447/08/15 هـ");
  const [academicTerm, setAcademicTerm] = useState("الفصل الدراسي الثاني");
  const [customTitle, setCustomTitle] = useState("");
  const [metaValues, setMetaValues] = useState<Record<string, string>>({});
  const [contentValues, setContentValues] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<OfficialA4PhotoItem[]>([]);
  const [qrUrl, setQrUrl] = useState("");
  const [qrLabel, setQrLabel] = useState("شاهد رقمي / رابط المرفقات");
  const [signers, setSigners] = useState<OfficialFormSigner[]>([]);
  const [mobileTab, setMobileTab] = useState<"editor" | "preview">("editor");
  const [savingCloud, setSavingCloud] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiTopicContext, setAiTopicContext] = useState("");

  const {
    containerRef: previewContainerRef,
    pageRef: previewPageRef,
    previewScale,
    wrapperWidth,
    wrapperHeight,
    recalculate: recalculatePreview,
    zoomLevel,
    zoomIn,
    zoomOut,
    resetZoom,
  } = usePreviewScale();

  const exportDocx = trpc.studio.exportDocx.useMutation();
  const fillOfficialForm = trpc.studio.fillOfficialForm.useMutation();
  const createWork = trpc.domain.work.create.useMutation();
  const saveReportDraft = trpc.domain.reportDraft.save.useMutation();

  useEffect(() => {
    const id = requestAnimationFrame(() => recalculatePreview());
    const timer = setTimeout(() => recalculatePreview(), 120);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer);
    };
  }, [mobileTab, activeForm?.slug, photos.length, qrUrl, themeId, recalculatePreview]);

  useEffect(() => {
    if (!activeForm) return;
    setCustomTitle(activeForm.title);
    const initialMeta: Record<string, string> = {};
    for (const f of activeForm.metaFields) {
      initialMeta[f.key] = f.defaultValue ?? "";
    }
    const initialContent: Record<string, string> = {};
    for (const f of activeForm.contentFields) {
      initialContent[f.key] = f.defaultValue ?? "";
    }
    setMetaValues(initialMeta);
    setContentValues(initialContent);
    setSigners(activeForm.defaultSigners.map(s => ({ ...s })));
    setPhotos([]);
    setQrUrl("");
    setMobileTab("editor");
    setAiPanelOpen(false);
    setAiTopicContext("");
  }, [activeForm?.slug]);

  const filteredForms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return OFFICIAL_FORMS_CATALOG.filter(form => {
      if (selectedRole !== "all" && !form.roles.includes(selectedRole)) return false;
      if (selectedCategory !== "all" && form.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        form.title.toLowerCase().includes(q) ||
        form.description.toLowerCase().includes(q) ||
        form.code.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, selectedRole, selectedCategory]);

  const documentData: OfficialA4DocumentData | null = activeForm
    ? {
        form: activeForm,
        themeId,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        customTitle,
        metaValues,
        contentValues,
        photos,
        qrUrl,
        qrLabel,
        signers,
        showMinistryLogo: true,
      }
    : null;

  const handleQuickSampleFill = () => {
    if (!activeForm) return;
    const nextMeta: Record<string, string> = {};
    for (const f of activeForm.metaFields) {
      nextMeta[f.key] = f.placeholder.replace(/^مثال:\s*/, "");
    }
    const nextContent: Record<string, string> = {};
    for (const f of activeForm.contentFields) {
      nextContent[f.key] = f.placeholder;
    }
    setMetaValues(nextMeta);
    setContentValues(nextContent);
    setQrUrl("https://sers.edu.sa/forms/" + activeForm.slug);
    const sampleNames = ["أ. عبدالله بن محمد العتيبي", "أ. فهد بن سعد القحطاني", "أ. خالد بن عبدالعزيز الدوسري"];
    setSigners(prev =>
      prev.map((s, idx) => ({
        ...s,
        name: s.name.trim() ? s.name : (sampleNames[idx % sampleNames.length] ?? "أ. محمد السبيعي"),
      })),
    );
    toast.success("تمت التعبئة النموذجية — يمكنك التعديل أو الطباعة مباشرة");
  };

  const handleAiAutoFill = async () => {
    if (!activeForm) return;
    if (!isAuthenticated) {
      toast.info("التعبئة الذكية بالذكاء الاصطناعي تتطلب تسجيل الدخول — يمكنك استخدام «تعبئة نموذجية» مجاناً");
      return;
    }
    const metaContext = activeForm.metaFields
      .map(f => {
        const v = metaValues[f.key]?.trim();
        return v ? `${f.label}: ${v}` : "";
      })
      .filter(Boolean)
      .join(" | ");
    const combinedContext = [aiTopicContext.trim(), customTitle.trim(), metaContext]
      .filter(Boolean)
      .join(" — ");
    const topicOrContext =
      combinedContext.length >= 3
        ? combinedContext
        : `${activeForm.title} — ${activeForm.description}`;

    const primaryRoleId = activeForm.roles[0];
    const roleLabel =
      OFFICIAL_FORM_ROLES.find(r => r.id === primaryRoleId)?.label ?? "معلم";

    try {
      const res = await fillOfficialForm.mutateAsync({
        formTitle: customTitle.trim() || activeForm.title,
        formCategory: activeForm.category,
        roleTitle: roleLabel,
        topicOrContext: topicOrContext.slice(0, 2400),
        contentFieldKeys: activeForm.contentFields.map(f => ({
          key: f.key,
          label: f.label,
        })),
      });
      if (res.fields && Object.keys(res.fields).length > 0) {
        setContentValues(prev => ({ ...prev, ...res.fields }));
        setAiPanelOpen(false);
        toast.success("تمت الصياغة والتعبئة الذكية بالذكاء الاصطناعي — راجع النصوص قبل الطباعة");
      } else {
        toast.info("لم تُرجع الصياغة حقولاً جديدة — جرّب كتابة تفاصيل أوضح للموضوع");
      }
    } catch (err) {
      toast.error(aiFailureMessage(err));
    }
  };

  const handlePhotoUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    if (!activeForm) return;
    const files = Array.from(event.target.files ?? []);
    if (!files.length) return;
    const remaining = Math.max(0, activeForm.photoSlots - photos.length);
    const selectedFiles = files.slice(0, remaining);
    if (!selectedFiles.length) {
      toast.info(`الحد الأقصى لهذا النموذج هو ${activeForm.photoSlots} صور`);
      return;
    }
    try {
      const compressed = await Promise.all(
        selectedFiles.map(async (file, idx) => ({
          id: `${Date.now()}-${idx}`,
          dataUrl: await compressImageLocally(file),
          caption: `شاهد رقم ${photos.length + idx + 1}`,
        })),
      );
      setPhotos(prev => [...prev, ...compressed]);
      toast.success(`تمت إضافة وضغط ${compressed.length} صورة محلياً`);
    } catch {
      toast.error("تعذر معالجة بعض الصور المختارة");
    } finally {
      event.target.value = "";
    }
  };

  const handlePrintPdf = async () => {
    if (!documentData) return;
    const ok = await printOfficialA4Document(documentData);
    if (!ok) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لفتح معاينة الطباعة الرسمية A4");
    }
  };

  const handleExportWord = async () => {
    if (!documentData) return;
    if (!isAuthenticated) {
      toast.info("تصدير Word (.docx) يتطلب تسجيل الدخول — الطباعة وحفظ PDF متاحة مجاناً للجميع");
      navigate("/login");
      return;
    }
    try {
      const metaRows = documentData.form.metaFields.map(f => [
        f.label,
        documentData.metaValues[f.key]?.trim() || "—",
      ]);
      const sections = [
        {
          heading: "البيانات الأساسية للنموذج",
          table: { headers: ["البند", "البيان"], rows: metaRows },
        },
        ...documentData.form.contentFields.map(f => ({
          heading: f.label,
          paragraphs: (documentData.contentValues[f.key]?.trim() || "—").split(/\r?\n/),
        })),
        ...(documentData.qrUrl.trim()
          ? [
              {
                heading: documentData.qrLabel.trim() || "رابط الشواهد المرفقة",
                paragraphs: [documentData.qrUrl.trim()],
              },
            ]
          : []),
        ...(documentData.signers.length > 0
          ? [
              {
                heading: "التوقيعات والاعتماد",
                table: {
                  headers: ["الصفة", "الاسم"],
                  rows: documentData.signers.map(s => [s.roleTitle, s.name || "........................"]),
                },
              },
            ]
          : []),
      ];

      const result = await exportDocx.mutateAsync({
        title: documentData.customTitle?.trim() || documentData.form.title,
        subtitle: `${documentData.educationDepartment} — ${documentData.academicTerm} (${documentData.hijriDate})`,
        schoolName: documentData.schoolName,
        sections,
      });
      downloadBase64File(result.base64, result.filename, result.mimeType);
      toast.success("تم تصدير ملف Word الرسمي (.docx) بنجاح");
    } catch {
      toast.error("تعذر تصدير ملف Word حالياً");
    }
  };

  const handleSaveToCloud = async () => {
    if (!documentData) return;
    if (!isAuthenticated) {
      toast.info("سجّل الدخول لحفظ النموذج في سحابة «أعمالي الرسمية» وإرساله للمراجعة");
      navigate("/login");
      return;
    }
    setSavingCloud(true);
    try {
      const title = (documentData.customTitle?.trim() || documentData.form.title).slice(0, 255);
      const created = await createWork.mutateAsync({
        title,
        type: "report",
        ownerType: "personal",
      });
      if (!created?.id) throw new Error("missing id");

      const metaSummary = documentData.form.metaFields
        .map(f => `${f.label}: ${documentData.metaValues[f.key]?.trim() || "—"}`)
        .join("\n");
      const contentSummary = documentData.form.contentFields
        .map(f => `${f.label}:\n${documentData.contentValues[f.key]?.trim() || "—"}`)
        .join("\n\n");

      const baseTpl = REPORT_TEMPLATE_DEFINITIONS.custom;
      const preparer = documentData.signers[0]?.name?.trim();
      const principal = documentData.signers[documentData.signers.length - 1]?.name?.trim();

      await saveReportDraft.mutateAsync({
        workItemId: created.id,
        expectedRevision: 0,
        schemaVersion: 2,
        templateId: "custom",
        templateVersionId: `${baseTpl.id}@${baseTpl.version}`,
        themeId: "formal",
        fontFamily: "Cairo",
        fieldDefinitions: toMutableFieldDefinitions(baseTpl.fields),
        fields: {
          summary: `${documentData.form.title} (${documentData.form.code})\n${metaSummary}`,
          implementation: contentSummary,
          ...(documentData.qrUrl.trim() ? { recommendations: `رابط الشواهد: ${documentData.qrUrl.trim()}` } : {}),
        },
        reportIdentity: {
          version: "1",
          ministryLogo: true,
          ...(documentData.schoolName.trim() ? { schoolName: documentData.schoolName.trim() } : {}),
          ...(preparer ? { reportPreparer: preparer } : {}),
          ...(principal && principal !== preparer ? { schoolPrincipal: principal } : {}),
        },
        evidenceAssetIds: [],
      });

      toast.success("تم حفظ النموذج في سحابة أعمالي الرسمية");
      navigate(`/work/${created.id}/report`);
    } catch {
      toast.error("تعذر الحفظ في السحابة، يرجى المحاولة مرة أخرى");
    } finally {
      setSavingCloud(false);
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />

      <main className="lg:mr-72">
        <div className="mx-auto max-w-7xl px-3 py-5 sm:px-6 sm:py-7">
          {!activeForm ? (
            /* ═══ Library View (33 Official MoE Forms) ═══ */
            <div className="space-y-6">
              {matchedSlug && slugParams?.slug && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900"
                >
                  <span>لم يتم العثور على نموذج بالمعرّف المطلوب — يمكنك اختيار أي نموذج رسمي من المكتبة أدناه.</span>
                  <button
                    type="button"
                    onClick={() => navigate("/forms")}
                    className="rounded-lg bg-amber-200/80 px-3 py-1 text-amber-950 hover:bg-amber-200"
                  >
                    العودة للمكتبة
                  </button>
                </div>
              )}
              <section className="rounded-3xl bg-gradient-to-l from-teal-900 via-teal-800 to-emerald-800 px-5 py-6 text-white shadow-lg sm:p-8">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="max-w-2xl">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-teal-50">
                      <Layers className="h-3.5 w-3.5 text-amber-300" />
                      محرك النماذج والتقارير الرسمية الموحّد — هوية وزارة التعليم
                    </span>
                    <h1
                      className="mt-3 text-2xl font-black sm:text-3xl"
                      style={{ fontFamily: "'Tajawal', sans-serif" }}
                    >
                      {OFFICIAL_FORMS_CATALOG.length} نموذجاً وتقريراً وسجلاً رسمياً تفاعلياً (A4 جاهز فوراً)
                    </h1>
                    <p className="mt-2 text-sm leading-6 text-teal-50/90">
                      اختر أي استمارة أو تقرير أو سجل مدرسي، أدخل بياناتك وشاهد ورقة A4 الرسمية بترويسة وزارة التعليم و6 ثيمات وصور شواهد ورمز QR تتحدث لحظياً — واطبعها PDF فوراً حتى بلا تسجيل دخول!
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => navigate("/forms/program-execution-report")}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-300 px-4 py-2.5 text-xs font-black text-slate-950 shadow-sm hover:bg-amber-200 sm:text-sm"
                    >
                      <Sparkles className="h-4 w-4" />
                      جرّب تقرير تنفيذ برنامج الآن
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate("/edu-tools")}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/20 sm:text-sm"
                    >
                      أدوات المعلم السريعة (QR + حاسبات)
                    </button>
                  </div>
                </div>
              </section>

              {/* Search & Role/Category Filters */}
              <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="relative">
                  <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="ابحث بالاسم أو الرمز: تقرير برنامج، زيارة صفية، PLC، إحالة PDPL، ميزانية، رياض أطفال..."
                    className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-10 pl-9 text-sm text-slate-900 outline-none focus:border-teal-500 focus:bg-white"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="مسح البحث"
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Role Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-slate-500">
                    <Users className="h-3.5 w-3.5" />
                    الدور:
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedRole("all")}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                      selectedRole === "all"
                        ? "bg-teal-700 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    الكل ({OFFICIAL_FORMS_CATALOG.length})
                  </button>
                  {OFFICIAL_FORM_ROLES.map(role => (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => setSelectedRole(role.id)}
                      className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                        selectedRole === role.id
                          ? "bg-teal-700 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>

                {/* Category Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-slate-500">
                    <FileText className="h-3.5 w-3.5" />
                    التصنيف:
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedCategory("all")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      selectedCategory === "all"
                        ? "bg-emerald-700 text-white"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    جميع التصنيفات
                  </button>
                  {OFFICIAL_FORM_CATEGORIES.map(cat => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        selectedCategory === cat.id
                          ? "bg-emerald-700 text-white"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* Forms Grid */}
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredForms.map(form => (
                  <article
                    key={form.slug}
                    className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-teal-400 hover:shadow-md"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                          {form.code}
                        </span>
                        <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                          {form.photoSlots > 0 && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">
                              {form.photoSlots} صور
                            </span>
                          )}
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                            QR + A4
                          </span>
                        </div>
                      </div>
                      <h2 className="mt-2.5 text-base font-extrabold text-slate-900">{form.title}</h2>
                      <p className="mt-1.5 text-xs leading-5 text-slate-600">{form.description}</p>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                      <span className="text-[11px] text-slate-500">
                        {form.metaFields.length} حقول بيانات · {form.defaultSigners.length} تواقيع
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate(`/forms/${form.slug}`)}
                        className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-teal-800"
                      >
                        تعبئة وطباعة A4
                      </button>
                    </div>
                  </article>
                ))}
              </section>

              {filteredForms.length === 0 && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                  <p className="text-sm font-bold text-slate-700">لم يتم العثور على نماذج مطابقة لبحثك.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedRole("all");
                      setSelectedCategory("all");
                    }}
                    className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white"
                  >
                    عرض جميع النماذج ({OFFICIAL_FORMS_CATALOG.length})
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* ═══ Split-Screen Interactive Editor + Live Scaled A4 Preview ═══ */
            <div className="space-y-4">
              {/* Top Action Bar */}
              <header className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => navigate("/forms")}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    aria-label="العودة لمكتبة النماذج"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                        {activeForm.code}
                      </span>
                      <h1 className="truncate text-base font-black text-slate-900 sm:text-lg">
                        {activeForm.title}
                      </h1>
                    </div>
                    <p className="text-xs text-slate-500">{activeForm.description}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isAuthenticated) {
                        toast.info("التعبئة الذكية بالذكاء الاصطناعي تتطلب تسجيل الدخول — يمكنك استخدام «تعبئة نموذجية» مجاناً");
                        return;
                      }
                      setAiPanelOpen(prev => !prev);
                    }}
                    disabled={fillOfficialForm.isPending}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-gradient-to-l from-violet-700 to-indigo-700 px-3 py-2 text-xs font-bold text-white shadow-sm hover:from-violet-800 hover:to-indigo-800 disabled:opacity-60"
                  >
                    {fillOfficialForm.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5" />
                    )}
                    تعبئة ذكية بالذكاء الاصطناعي
                  </button>
                  <button
                    type="button"
                    onClick={handleQuickSampleFill}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    تعبئة نموذجية
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintPdf}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة / حفظ PDF رسمي A4
                  </button>
                  <button
                    type="button"
                    onClick={handleExportWord}
                    disabled={exportDocx.isPending}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
                  >
                    {exportDocx.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileDown className="h-3.5 w-3.5" />
                    )}
                    تصدير Word (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveToCloud}
                    disabled={savingCloud}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                  >
                    {savingCloud ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="h-3.5 w-3.5" />
                    )}
                    حفظ في سحابة أعمالي
                  </button>
                </div>
              </header>

              {aiPanelOpen && (
                <section className="rounded-2xl border border-violet-200 bg-violet-50/70 p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wand2 className="h-4 w-4 text-violet-700" />
                      <h2 className="text-sm font-extrabold text-violet-950">
                        تعبئة ذكية بالذكاء الاصطناعي ({activeForm.contentFields.length} حقول)
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAiPanelOpen(false)}
                      aria-label="إغلاق لوحة التعبئة الذكية"
                      className="rounded-lg p-1 text-violet-700 hover:bg-violet-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-violet-900/80">
                    اكتب نبذة مختصرة عن البرنامج أو النشاط أو الواقعة (دون أسماء طلاب أو أرقام هوية — تُنقّح البيانات الحساسة تلقائياً قبل الإرسال)، وسيصيغ الذكاء الاصطناعي جميع حقول هذا النموذج بلغة رسمية سعودية.
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={aiTopicContext}
                      onChange={e => setAiTopicContext(e.target.value)}
                      placeholder={`مثال: تنفيذ ${activeForm.title} للصف الخامس بمشاركة 28 طالباً لمدة ساعتين...`}
                      className="min-h-10 flex-1 rounded-xl border border-violet-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      onClick={handleAiAutoFill}
                      disabled={fillOfficialForm.isPending}
                      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-violet-700 px-4 py-2 text-xs font-bold text-white hover:bg-violet-800 disabled:opacity-60"
                    >
                      {fillOfficialForm.isPending ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          جاري الصياغة الرسمية...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          صياغة وتعبئة الآن
                        </>
                      )}
                    </button>
                  </div>
                </section>
              )}

              {/* Mobile Switcher */}
              <div className="grid grid-cols-2 gap-2 xl:hidden">
                <button
                  type="button"
                  onClick={() => setMobileTab("editor")}
                  className={`min-h-10 rounded-xl text-xs font-bold ${
                    mobileTab === "editor"
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  تحرير البيانات
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTab("preview")}
                  className={`min-h-10 rounded-xl text-xs font-bold ${
                    mobileTab === "preview"
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  معاينة ورقة A4 الرسمية
                </button>
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                {/* Right Column: Interactive Form Controls */}
                <div className={`space-y-4 xl:col-span-5 ${mobileTab === "preview" ? "hidden xl:block" : ""}`}>
                  {/* Theme & Official Header Card */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                      <Palette className="h-4 w-4 text-teal-700" />
                      الهوية البصرية والترويسة الرسمية
                    </h2>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {OFFICIAL_A4_THEMES.map(t => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setThemeId(t.id)}
                          className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-right text-[11px] font-bold transition ${
                            themeId === t.id
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <span
                            className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/50"
                            style={{ backgroundColor: t.primary }}
                          />
                          <span className="truncate">{t.label}</span>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">إدارة التعليم</span>
                        <input
                          type="text"
                          value={educationDepartment}
                          onChange={e => setEducationDepartment(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">اسم المدرسة</span>
                        <input
                          type="text"
                          value={schoolName}
                          onChange={e => setSchoolName(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">التاريخ الهجري</span>
                        <input
                          type="text"
                          value={hijriDate}
                          onChange={e => setHijriDate(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">الفصل الدراسي</span>
                        <input
                          type="text"
                          value={academicTerm}
                          onChange={e => setAcademicTerm(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                        />
                      </label>
                    </div>
                  </section>

                  {/* Metadata Fields */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="text-sm font-extrabold text-slate-900">البيانات الأساسية للنموذج</h2>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-600">عنوان الوثيقة الرسمي</span>
                      <input
                        type="text"
                        value={customTitle}
                        onChange={e => setCustomTitle(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold outline-none focus:border-teal-500"
                      />
                    </label>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {activeForm.metaFields.map(field => (
                        <label key={field.key} className="block">
                          <span className="text-[11px] font-bold text-slate-600">{field.label}</span>
                          <input
                            type="text"
                            value={metaValues[field.key] ?? ""}
                            onChange={e =>
                              setMetaValues(prev => ({ ...prev, [field.key]: e.target.value }))
                            }
                            placeholder={field.placeholder}
                            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                          />
                        </label>
                      ))}
                    </div>
                  </section>

                  {/* Framed Content Fields */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="text-sm font-extrabold text-slate-900">محتوى وتفاصيل التقرير / السجل</h2>
                    {activeForm.contentFields.map(field => (
                      <label key={field.key} className="block">
                        <span className="text-[11px] font-bold text-slate-600">{field.label}</span>
                        <textarea
                          rows={field.rows ?? 3}
                          value={contentValues[field.key] ?? ""}
                          onChange={e =>
                            setContentValues(prev => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-5 outline-none focus:border-teal-500"
                        />
                      </label>
                    ))}
                  </section>

                  {/* Photos Upload (if supported) */}
                  {activeForm.photoSlots > 0 && (
                    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex items-center justify-between">
                        <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                          <ImagePlus className="h-4 w-4 text-teal-700" />
                          الشواهد المصوّرة ({photos.length} / {activeForm.photoSlots})
                        </h2>
                        <label className="cursor-pointer rounded-lg bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-100">
                          إضافة صور
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            multiple
                            onChange={handlePhotoUpload}
                            className="hidden"
                          />
                        </label>
                      </div>
                      {photos.length > 0 && (
                        <div className="space-y-2">
                          {photos.map((photo, idx) => (
                            <div
                              key={photo.id}
                              className="flex items-center gap-2 rounded-xl border border-slate-200 p-2"
                            >
                              <img
                                src={photo.dataUrl}
                                alt={photo.caption}
                                className="h-12 w-16 rounded object-cover"
                              />
                              <input
                                type="text"
                                value={photo.caption}
                                onChange={e =>
                                  setPhotos(prev =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, caption: e.target.value } : item,
                                    ),
                                  )
                                }
                                placeholder="وصف الصورة"
                                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                aria-label="حذف الصورة"
                                onClick={() => setPhotos(prev => prev.filter((_, i) => i !== idx))}
                                className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Inline QR & Signers */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                      <QrCode className="h-4 w-4 text-teal-700" />
                      رمز QR المرفق والتواقيع الرسمية
                    </h2>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">
                          رابط الشاهد (Drive / OneDrive / SERS)
                        </span>
                        <input
                          type="url"
                          dir="ltr"
                          value={qrUrl}
                          onChange={e => setQrUrl(e.target.value)}
                          placeholder="https://drive.google.com/..."
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-600">وصف رمز QR</span>
                        <input
                          type="text"
                          value={qrLabel}
                          onChange={e => setQrLabel(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500"
                        />
                      </label>
                    </div>

                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <span className="text-[11px] font-bold text-slate-600">خانات التوقيع والاعتماد:</span>
                      {signers.map((signer, idx) => (
                        <div key={idx} className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={signer.roleTitle}
                            onChange={e =>
                              setSigners(prev =>
                                prev.map((s, i) => (i === idx ? { ...s, roleTitle: e.target.value } : s)),
                              )
                            }
                            placeholder="الصفة (معد التقرير / مدير المدرسة)"
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={signer.name}
                            onChange={e =>
                              setSigners(prev =>
                                prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)),
                              )
                            }
                            placeholder="الاسم الثلاثي"
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </section>
                </div>

                {/* Left Column: Live Scaled A4 Preview */}
                <div className={`xl:col-span-7 ${mobileTab === "editor" ? "hidden xl:block" : ""}`}>
                  <div className="sticky top-4 rounded-2xl border border-slate-200 bg-slate-200/80 p-3 shadow-inner">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                      <span className="text-xs font-bold text-slate-700">
                        معاينة حية لورقة A4 الرسمية (تتحدث فورياً)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <div className="flex items-center rounded-lg border border-slate-300 bg-white p-0.5 text-[11px] font-bold text-slate-700">
                          <button
                            type="button"
                            onClick={zoomOut}
                            aria-label="تصغير المعاينة"
                            className="rounded px-1.5 py-0.5 hover:bg-slate-100"
                          >
                            <ZoomOut className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={resetZoom}
                            className="px-1.5 py-0.5 hover:bg-slate-100"
                          >
                            {zoomLevel}%
                          </button>
                          <button
                            type="button"
                            onClick={zoomIn}
                            aria-label="تكبير المعاينة"
                            className="rounded px-1.5 py-0.5 hover:bg-slate-100"
                          >
                            <ZoomIn className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handlePrintPdf}
                          className="rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-bold text-white hover:bg-teal-800"
                        >
                          طباعة / PDF
                        </button>
                      </div>
                    </div>
                    <div
                      ref={previewContainerRef}
                      className="overflow-auto rounded-xl"
                      style={{ padding: "8px 4px", minHeight: "200px" }}
                    >
                      <div
                        style={{
                          width: `${wrapperWidth}px`,
                          height: `${wrapperHeight}px`,
                          margin: "0 auto",
                          position: "relative",
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            width: "794px",
                            transformOrigin: "top right",
                            transform: `scale(${previewScale})`,
                            transition: "transform 0.15s ease-out",
                          }}
                        >
                          <div ref={previewPageRef}>
                            {documentData && <OfficialA4Document data={documentData} />}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

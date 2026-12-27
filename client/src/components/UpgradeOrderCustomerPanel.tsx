import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, FileDown, FolderCheck, Globe, Link2, Loader2, Palette, RefreshCw, Send, ShieldCheck, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

export interface UpgradeDesignOption {
  designId: string;
  labelAr: string;
  descriptionAr: string;
  accentHex: string;
}

const DESIGN_ACCENT_BY_ID: Record<string, string> = {
  "upg-moe-card": "#006D5E",
  "upg-executive": "#0F766E",
  "upg-portfolio-grid": "#155E75",
  "upg-low-ink": "#1E293B",
  "upg-formal-frame": "#065F46",
};

export const CUSTOMER_UPGRADE_DESIGNS: readonly UpgradeDesignOption[] = [
  {
    designId: "upg-moe-card",
    labelAr: "البطاقة التنظيمية المدرسية",
    descriptionAr: "تخطيط مدرسي منظم ببطاقات مؤطرة وهوية مدرسية مخصّصة دون انتحال شعار حكومي",
    accentHex: "#006D5E",
  },
  {
    designId: "upg-executive",
    labelAr: "التقرير التنفيذي مع فهرس وملخص",
    descriptionAr: "ملخص تنفيذي وفهرس محتويات واضح للمشرفين والقيادة",
    accentHex: "#0F766E",
  },
  {
    designId: "upg-portfolio-grid",
    labelAr: "شبكة ملف الإنجاز والشواهد",
    descriptionAr: "عرض منظم للشواهد المصورة في شبكة ثنائية دون قص للزوايا",
    accentHex: "#155E75",
  },
  {
    designId: "upg-low-ink",
    labelAr: "نسخة الطباعة الاقتصادية",
    descriptionAr: "خلفية بيضاء وتباين عالٍ للطباعة المدرسية المباشرة",
    accentHex: "#1E293B",
  },
  {
    designId: "upg-formal-frame",
    labelAr: "الإطار الرسمي للترقية",
    descriptionAr: "إطار مزدوج رسمي مع تنقية تلقائية لأي روابط ترويجية",
    accentHex: "#065F46",
  },
] as const;

export interface CustomerUpgradeDriveFolder {
  path: string;
  folderId: string;
  provisioningMode?: "planned_local" | "provisioned_live_drive";
  verifiedByDriveReadback?: boolean;
}

export interface CustomerUpgradeOrderSummary {
  orderId: string;
  orderRef: string;
  designId: string;
  templateLabel: string;
  schoolContext: string;
  track: "pdf_design" | "hybrid_google_sites";
  status: string;
  driveProvisioningStatus?: "not_started" | "planned_local_only" | "provisioned_live_drive";
  driveRootId?: string | null;
  driveOauthSubject?: string | null;
  driveAccessState?: "bound" | "partially_revoked" | "revoked" | null;
  driveTree?: CustomerUpgradeDriveFolder[];
  lastDriveErrorAr?: string | null;
  proofApproved: boolean;
  createdAt: string;
}

const CUSTOMER_ORDERS_STORAGE_KEY = "sers:upgrade-orders:durable-queue:v1";

export function loadPersistedUpgradeOrders(): CustomerUpgradeOrderSummary[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(CUSTOMER_ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomerUpgradeOrderSummary[]) : [];
  } catch {
    return [];
  }
}

export function savePersistedUpgradeOrders(orders: CustomerUpgradeOrderSummary[]): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(CUSTOMER_ORDERS_STORAGE_KEY, JSON.stringify(orders));
  } catch {
    // ignore storage quota
  }
}

export function buildManualWhatsAppDraftText(orderRef: string, templateLabel: string): string {
  return `مرجع الطلب: ${orderRef.trim()} | القالب: ${templateLabel.trim()}`;
}

export function UpgradeOrderCustomerPanel({
  defaultSchoolName = "",
  defaultOwnerName = "",
  sourceWorkIds = [],
  verifiedQrUrl = "",
  onCreateOrder,
}: {
  defaultSchoolName?: string;
  defaultOwnerName?: string;
  sourceWorkIds?: number[];
  verifiedQrUrl?: string;
  onCreateOrder?: (order: CustomerUpgradeOrderSummary) => Promise<void> | void;
}) {
  const utils = trpc.useUtils();
  const designsQuery = trpc.upgrade.listDesigns.useQuery(undefined, { retry: false });
  const myOrdersQuery = trpc.upgrade.listMyOrders.useQuery(undefined, { retry: false });
  const createOrderMutation = trpc.upgrade.createOrder.useMutation({
    onSuccess: () => {
      void utils.upgrade.listMyOrders.invalidate();
    },
  });
  const renderDesignPdfMutation = trpc.upgrade.renderDesignPdf.useMutation();
  const approveProofMutation = trpc.upgrade.approveProof.useMutation({
    onSuccess: () => {
      void utils.upgrade.listMyOrders.invalidate();
    },
  });
  const provisionDriveMutation = trpc.upgrade.provisionDriveWorkspace.useMutation({
    onSuccess: () => {
      void utils.upgrade.listMyOrders.invalidate();
    },
  });
  const denyDriveConsentMutation = trpc.upgrade.denyDriveConsent.useMutation({
    onSuccess: () => {
      void utils.upgrade.listMyOrders.invalidate();
    },
  });
  const revokeDriveBindingMutation = trpc.upgrade.revokeDriveBinding.useMutation({
    onSuccess: () => {
      void utils.upgrade.listMyOrders.invalidate();
    },
  });

  const designOptions = useMemo<readonly UpgradeDesignOption[]>(() => {
    const remote = designsQuery.data?.designs;
    if (!remote || remote.length === 0) return CUSTOMER_UPGRADE_DESIGNS;
    return remote.map(item => ({
      designId: item.designId,
      labelAr: item.labelAr,
      descriptionAr: item.descriptionAr,
      accentHex: DESIGN_ACCENT_BY_ID[item.designId] ?? "#006D5E",
    }));
  }, [designsQuery.data?.designs]);

  const [selectedDesignId, setSelectedDesignId] = useState<string>(CUSTOMER_UPGRADE_DESIGNS[0].designId);
  const [track, setTrack] = useState<"pdf_design" | "hybrid_google_sites">("pdf_design");
  const [title, setTitle] = useState("ملف الإنجاز والتقارير المعتمدة");
  const [schoolName, setSchoolName] = useState(defaultSchoolName);
  const [ownerName, setOwnerName] = useState(defaultOwnerName);
  const [summary, setSummary] = useState("ملخص الأعمال والشواهد المعتمدة جاهز للترقية دون إعادة كتابة البيانات.");
  const [confirmed, setConfirmed] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [localOrders, setLocalOrders] = useState<CustomerUpgradeOrderSummary[]>(() => loadPersistedUpgradeOrders());
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const [driveSubjectInput, setDriveSubjectInput] = useState("https://accounts.google.com|upgrade-test-owner");
  const [driveRootInput, setDriveRootInput] = useState("");
  const [driveReadbackByOrder, setDriveReadbackByOrder] = useState<Record<string, { verifiedCount: number; totalFolders: number; verifiedOwnerOnly: boolean; liveReadbackExecuted: boolean }>>({});
  const [whatsAppDraftByOrder, setWhatsAppDraftByOrder] = useState<Record<string, string>>({});
  const [driveActionErrorByOrder, setDriveActionErrorByOrder] = useState<Record<string, string>>({});

  const defaultTestRootFolderId = designsQuery.data?.defaultTestRootFolderId ?? "";
  const effectiveDriveRootId = driveRootInput.trim() || defaultTestRootFolderId;

  const selectedDesign = useMemo(
    () => designOptions.find(d => d.designId === selectedDesignId) ?? designOptions[0],
    [designOptions, selectedDesignId],
  );

  const orders = useMemo<CustomerUpgradeOrderSummary[]>(() => {
    const serverOrders = myOrdersQuery.data;
    if (Array.isArray(serverOrders)) {
      return serverOrders.map(row => {
        const matchedDesign =
          designOptions.find(d => d.labelAr === row.templateLabel)?.designId ?? "upg-formal-frame";
        return {
          orderId: row.orderId,
          orderRef: row.orderRef,
          designId: matchedDesign,
          templateLabel: row.templateLabel,
          schoolContext: row.schoolContext,
          track: row.track,
          status: row.status,
          driveProvisioningStatus: row.driveProvisioningStatus ?? "not_started",
          driveRootId: row.driveBinding?.driveRootId ?? null,
          driveOauthSubject: row.driveBinding?.oauthIssuerSubject ?? null,
          driveAccessState: row.driveBinding?.accessState ?? null,
          driveTree: (row.driveTree ?? []).map(node => ({
            path: node.path,
            folderId: node.folderId,
            provisioningMode: node.provisioningMode,
            verifiedByDriveReadback: node.verifiedByDriveReadback,
          })),
          lastDriveErrorAr: row.lastDriveErrorAr ?? null,
          proofApproved: Boolean(row.proof?.approvedByOwnerId),
          createdAt: row.createdAt,
        };
      });
    }
    return localOrders;
  }, [myOrdersQuery.data, localOrders, designOptions]);

  const handleRenderDirectPdf = async () => {
    if (!title.trim() || !summary.trim()) {
      toast.error("أدخل عنوان الوثيقة والملخص أولًا لمعاينة PDF.");
      return;
    }
    try {
      const result = await renderDesignPdfMutation.mutateAsync({
        designId: selectedDesign.designId,
        title: title.trim(),
        schoolName: schoolName.trim(),
        ownerName: ownerName.trim(),
        summary: summary.trim(),
        ...(verifiedQrUrl.trim() ? { qrUrl: verifiedQrUrl.trim() } : {}),
      });
      const bytes = Uint8Array.from(atob(result.base64), ch => ch.charCodeAt(0));
      const blob = new Blob([bytes], { type: result.mimeType });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = result.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      toast.success(`تم تنزيل ملف PDF بالتصميم المختار (${selectedDesign.labelAr})`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر توليد ملف PDF بالتصميم المختار");
    }
  };

  const handleSubmitOrder = async () => {
    setSubmitError(null);
    if (!confirmed) {
      toast.error("يرجى تأكيد رغبتك في إنشاء طلب الترقية قبل الإرسال.");
      return;
    }
    if (!schoolName.trim() || !title.trim()) {
      toast.error("أدخل عنوان الملف واسم المدرسة أولًا.");
      return;
    }
    const validSourceIds = sourceWorkIds.filter(id => Number.isInteger(id) && id > 0);
    if (validSourceIds.length === 0) {
      const msg = "يجب ربط عمل سحابي محفوظ واحد على الأقل قبل تسجيل طلب الترقية في الخادم.";
      setSubmitError(msg);
      toast.error(msg);
      return;
    }
    try {
      const response = await createOrderMutation.mutateAsync({
        schoolContext: schoolName.trim(),
        track,
        designId: selectedDesign.designId,
        templateLabel: selectedDesign.labelAr,
        sourceWorkIds: validSourceIds,
        userConfirmed: true,
      });
      const order: CustomerUpgradeOrderSummary = {
        orderId: response.order.orderId,
        orderRef: response.order.orderRef,
        designId: selectedDesign.designId,
        templateLabel: response.order.templateLabel,
        schoolContext: response.order.schoolContext,
        track: response.order.track,
        status: response.order.status,
        proofApproved: Boolean(response.order.proof?.approvedByOwnerId),
        createdAt: response.order.createdAt,
      };
      setConfirmed(false);
      setLocalOrders(prev => {
        const next = [order, ...prev.filter(o => o.orderRef !== order.orderRef)];
        savePersistedUpgradeOrders(next);
        return next;
      });
      await onCreateOrder?.(order);
      toast.success(`تم تسجيل طلب الترقية (${order.orderRef}) في قاعدة البيانات — يمكنك نسخ مسودة واتساب يدويًا`);
    } catch (error) {
      const msg =
        error instanceof Error && error.message
          ? `تعذر تسجيل طلب الترقية على الخادم: ${error.message}`
          : "تعذر تسجيل طلب الترقية على الخادم. يرجى التأكد من تسجيل الدخول والمحاولة مجددًا.";
      setSubmitError(msg);
      toast.error(msg);
    }
  };

  const handleApproveProof = async (order: CustomerUpgradeOrderSummary) => {
    try {
      await approveProofMutation.mutateAsync({ orderId: order.orderId });
      toast.success(`تم اعتماد البروفة بنجاح للطلب ${order.orderRef}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر اعتماد البروفة");
    }
  };

  const getEditableWhatsAppDraft = (order: CustomerUpgradeOrderSummary): string => {
    const existing = whatsAppDraftByOrder[order.orderRef];
    if (existing !== undefined) return existing;
    return buildManualWhatsAppDraftText(order.orderRef, order.templateLabel);
  };

  const handleCopyWhatsAppDraft = async (order: CustomerUpgradeOrderSummary) => {
    const text = getEditableWhatsAppDraft(order).trim() || buildManualWhatsAppDraftText(order.orderRef, order.templateLabel);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedRef(order.orderRef);
      setTimeout(() => setCopiedRef(null), 2000);
      toast.success("تم نسخ مسودة واتساب القابلة للتعديل (لا يتم إرسال أي رسالة تلقائيًا)");
    } catch {
      toast.error("تعذر النسخ التلقائي — يمكنك نسخ النص من حقل المسودة يدويًا");
    }
  };

  const handleProvisionDriveWorkspace = async (order: CustomerUpgradeOrderSummary, isResume = false) => {
    setDriveActionErrorByOrder(prev => {
      const copy = { ...prev };
      delete copy[order.orderId];
      return copy;
    });
    const rootId = (order.driveRootId || effectiveDriveRootId).trim();
    const subject = (order.driveOauthSubject || driveSubjectInput).trim();
    if (!rootId) {
      const msg = "أدخل معرّف مجلد الجذر المأذون في Google Drive قبل بدء الربط.";
      setDriveActionErrorByOrder(prev => ({ ...prev, [order.orderId]: msg }));
      toast.error(msg);
      return;
    }
    try {
      const res = await provisionDriveMutation.mutateAsync({
        orderId: order.orderId,
        oauthIssuerSubject: subject,
        driveRootId: rootId,
        idempotencyKey: isResume
          ? `j08-resume-${order.orderRef}-${Date.now()}`
          : `j08-bind-${order.orderRef}`,
      });
      setDriveReadbackByOrder(prev => ({
        ...prev,
        [order.orderId]: {
          verifiedCount: res.provisionedFolders.filter(f => f.verifiedByReadback).length,
          totalFolders: res.provisionedFolders.length,
          verifiedOwnerOnly: res.nonOwnerPermissionCount === 0,
          liveReadbackExecuted: true,
        },
      }));
      toast.success(
        isResume
          ? `تم استئناف ربط Google Drive بنجاح دون تكرار (${res.provisionedFolders.length}/4 مجلدات موثّقة بالقراءة)`
          : `تم ربط وتهيئة ${res.provisionedFolders.length}/4 مجلدات في Google Drive بنجاح`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : "تعذر ربط مساحة Google Drive — يظل مسار PDF المباشر متاحًا.";
      setDriveActionErrorByOrder(prev => ({ ...prev, [order.orderId]: msg }));
      toast.error(msg);
    }
  };

  const handleVerifyDriveReadback = async (order: CustomerUpgradeOrderSummary) => {
    try {
      const status = await utils.upgrade.readDriveBindingStatus.fetch({
        orderId: order.orderId,
        liveReadback: true,
      });
      setDriveReadbackByOrder(prev => ({
        ...prev,
        [order.orderId]: {
          verifiedCount: status.verifiedCount,
          totalFolders: status.totalFolders,
          verifiedOwnerOnly: status.verifiedOwnerOnly,
          liveReadbackExecuted: status.liveReadbackExecuted,
        },
      }));
      toast.success(`نتيجة إعادة قراءة المجلدات: ${status.verifiedCount}/${status.totalFolders}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذرت إعادة قراءة مجلدات Drive");
    }
  };

  const handleDenyDriveConsent = async (order: CustomerUpgradeOrderSummary) => {
    try {
      await denyDriveConsentMutation.mutateAsync({ orderId: order.orderId });
      toast.info("تم تسجيل رفض إذن Google Drive — بقي الطلب في انتظار الربط مع بقاء تصدير PDF المباشر متاحًا.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل رفض الإذن");
    }
  };

  const handlePartialRevokeDrive = async (order: CustomerUpgradeOrderSummary) => {
    try {
      await revokeDriveBindingMutation.mutateAsync({
        orderId: order.orderId,
        scope: "partial",
      });
      toast.info("تم تسجيل سحب الإذن الجزئي — أعد الاتصال بنفس الحساب للاستئناف دون إنشاء مجلدات مكررة.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل سحب الإذن");
    }
  };

  return (
    <section
      dir="rtl"
      data-testid="upgrade-order-customer-panel"
      className="space-y-5 rounded-2xl border border-teal-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-black text-slate-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
            <Palette className="h-5 w-5 text-teal-700" />
            تصاميم الترقية المدرسية والخدمة الإلكترونية
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            اختر أحد التصاميم الخمسة المعتمدة لمعاينة بياناتك ورمز التحقق مباشرة، أو أنشئ طلب ترقية PDF أو موقع Google Sites هجين دون إعادة كتابة بياناتك.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-800">
          <ShieldCheck className="h-3.5 w-3.5" />
          لا يتم إرسال واتساب أو نشر مواقع تلقائيًا
        </span>
      </div>

      {/* 5 Permitted Designs Selector */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {designOptions.map(design => {
          const active = design.designId === selectedDesignId;
          return (
            <button
              key={design.designId}
              type="button"
              onClick={() => setSelectedDesignId(design.designId)}
              aria-pressed={active}
              data-testid={`upgrade-design-${design.designId}`}
              className={`min-h-11 rounded-xl border p-3 text-right transition ${
                active
                  ? "border-teal-600 bg-teal-50/70 ring-2 ring-teal-500/20"
                  : "border-slate-200 bg-white hover:border-teal-300"
              }`}
            >
              <div className="mb-1.5 h-1.5 w-10 rounded-full" style={{ backgroundColor: design.accentHex }} />
              <div className="text-xs font-extrabold text-slate-900">{design.labelAr}</div>
              <p className="mt-1 text-[11px] leading-5 text-slate-600">{design.descriptionAr}</p>
            </button>
          );
        })}
      </div>

      {/* Live Field/QR Substitution Preview + Order Form */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <h3 className="text-xs font-extrabold text-slate-800">تخصيص بيانات المعاينة والطلب</h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="text-xs font-bold text-slate-700">
              مسار الخدمة
              <select
                value={track}
                onChange={e => setTrack(e.target.value as "pdf_design" | "hybrid_google_sites")}
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="pdf_design">تصميم PDF مباشر / احترافي</option>
                <option value="hybrid_google_sites">خدمة Google Sites الهجينة (عبر Google Drive)</option>
              </select>
            </label>
            <label className="text-xs font-bold text-slate-700">
              اسم المدرسة / الجهة
              <input
                type="text"
                value={schoolName}
                onChange={e => setSchoolName(e.target.value)}
                placeholder="مثال: ابتدائية النور"
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              عنوان الوثيقة
              <input
                type="text"
                value={title}
                onChange={e => setTitle(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              اسم صاحب الملف
              <input
                type="text"
                value={ownerName}
                onChange={e => setOwnerName(e.target.value)}
                placeholder="الاسم الكامل"
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              />
            </label>
          </div>
          {track === "hybrid_google_sites" && (
            <div
              role="note"
              data-testid="upgrade-human-boundary-note"
              className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-[11px] leading-5 text-amber-950"
            >
              <strong>حدود التنفيذ الآلي والاستكمال البشري:</strong> يتم تسجيل الطلب وتتبع مراحله وتنظيم مجلدات Google Drive المأذونة آليًا، بينما يتطلب بناء ونشر موقع Google Sites ومراجعة البروفة استكمالًا بشريًا واعتمادًا صريحًا من المستفيد دون أي نشر أو إرسال رسائل تلقائيًا.
            </div>
          )}
          <label className="block text-xs font-bold text-slate-700">
            الملخص المعتمد
            <textarea
              rows={3}
              value={summary}
              onChange={e => setSummary(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
            />
          </label>
          <label className="flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50/50 p-2.5 text-xs text-teal-950">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={e => setConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-teal-700"
            />
            <span>
              أؤكد طلب الترقية بناءً على أعمالي المرتبطة ({sourceWorkIds.length} عمل) وأعلم أن اعتماد البروفة حصري لي وأن التنزيل الشخصي متاح دائمًا دون Google Drive.
            </span>
          </label>
          {submitError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-800">
              {submitError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={renderDesignPdfMutation.isPending}
              onClick={() => void handleRenderDirectPdf()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-teal-300 bg-white px-3 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
            >
              {renderDesignPdfMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
              تصدير PDF بالتصميم المختار
            </button>
            <button
              type="button"
              disabled={!confirmed || createOrderMutation.isPending}
              onClick={() => void handleSubmitOrder()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {createOrderMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              تأكيد وتسجيل طلب الترقية
            </button>
          </div>
        </div>

        {/* Live Design Preview Card */}
        <div
          className="flex flex-col justify-between rounded-xl border-2 bg-white p-5"
          style={{ borderColor: selectedDesign.accentHex }}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 text-[11px] font-bold" style={{ color: selectedDesign.accentHex }}>
              <span>{schoolName.trim() || "هوية مدرسية مخصّصة (SERS)"}</span>
              <span>{selectedDesign.labelAr}</span>
            </div>
            <h3 className="text-base font-black text-slate-900">{title || "عنوان الوثيقة"}</h3>
            <p className="text-xs text-slate-600">
              {schoolName ? `الجهة: ${schoolName}` : "أدخل اسم المدرسة للمعاينة"}
              {ownerName ? ` · إعداد: ${ownerName}` : ""}
            </p>
            <p className="rounded-lg bg-slate-50 p-3 text-xs leading-6 text-slate-700">{summary}</p>
            {verifiedQrUrl && (
              <div className="rounded-lg border border-dashed border-teal-300 bg-teal-50/50 p-2 text-[11px] text-teal-900">
                <span className="font-bold">رابط التحقق المضمّن: </span>
                <span dir="ltr" className="font-mono break-all">{verifiedQrUrl}</span>
              </div>
            )}
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              {track === "hybrid_google_sites" ? <Globe className="h-3.5 w-3.5 text-teal-700" /> : <FileDown className="h-3.5 w-3.5 text-teal-700" />}
              {track === "hybrid_google_sites" ? "مسار Google Sites الهجين" : "تصدير PDF مباشر"}
            </span>
            <span>منقّى من أي روابط ترويجية</span>
          </div>
        </div>
      </div>

      {/* Persisted Customer Orders + In-App J08 Drive Binding + Editable Manual WhatsApp Draft */}
      {orders.length > 0 && (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <h3 className="text-xs font-extrabold text-slate-800">طلبات الترقية المسجلة ({orders.length})</h3>
          {orders.map(order => {
            const draftMsg = getEditableWhatsAppDraft(order);
            const driveFolders = order.driveTree ?? [];
            const verifiedFoldersCount = driveFolders.filter(f => f.verifiedByDriveReadback).length;
            const readback = driveReadbackByOrder[order.orderId];
            const driveError = driveActionErrorByOrder[order.orderId] || order.lastDriveErrorAr;
            const isHybridSites = order.track === "hybrid_google_sites";
            const needsBindingOrResume =
              isHybridSites &&
              (order.status === "awaiting_drive_binding" ||
                order.driveAccessState === "partially_revoked" ||
                order.driveAccessState === "revoked");
            return (
              <div
                key={order.orderRef}
                data-testid={`upgrade-order-card-${order.orderRef}`}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-teal-800">{order.orderRef}</span>
                      <span className="font-bold text-slate-900">{order.templateLabel}</span>
                      <span
                        data-testid={`upgrade-order-status-${order.orderRef}`}
                        className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-900"
                      >
                        {order.status}
                      </span>
                      {isHybridSites && order.driveProvisioningStatus && (
                        <span
                          data-testid={`upgrade-drive-mode-${order.orderRef}`}
                          className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-800"
                        >
                          {order.driveProvisioningStatus}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      {order.schoolContext} · المسار: {isHybridSites ? "Google Sites هجين (استكمال بشري)" : "تصميم PDF مباشر"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {order.status === "proof_ready_for_owner" && !order.proofApproved && (
                      <button
                        type="button"
                        disabled={approveProofMutation.isPending}
                        onClick={() => void handleApproveProof(order)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        اعتماد البروفة (حصري للمستفيد)
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={renderDesignPdfMutation.isPending}
                      onClick={() => void handleRenderDirectPdf()}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-[11px] font-bold text-teal-800 hover:bg-teal-50"
                    >
                      <FileDown className="h-3.5 w-3.5" />
                      PDF المباشر (متاح دائمًا)
                    </button>
                  </div>
                </div>

                {/* In-App J08 Google Drive Workspace Binding & 4/4 Folder Readback Panel */}
                {isHybridSites && (
                  <div
                    data-testid="upgrade-drive-binding-panel"
                    className="space-y-2.5 rounded-xl border border-teal-200 bg-white p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-teal-900">
                        <FolderCheck className="h-4 w-4 text-teal-700" />
                        ربط مساحة Google Drive المأذونة (مجلدات {readback ? `${readback.verifiedCount}/${readback.totalFolders}` : `${verifiedFoldersCount}/${driveFolders.length || 4}`})
                      </span>
                      <span className="text-[10px] font-semibold text-amber-800">
                        استكمال Google Sites بشري بالكامل — لا نشر آلي
                      </span>
                    </div>

                    {driveError && (
                      <div
                        role="alert"
                        data-testid="upgrade-drive-error-banner"
                        className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>{driveError}</span>
                      </div>
                    )}

                    {needsBindingOrResume && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="text-[11px] font-bold text-slate-700">
                          معرّف مجلد الجذر المأذون في Drive
                          <input
                            type="text"
                            dir="ltr"
                            data-testid="upgrade-drive-root-input"
                            value={driveRootInput || order.driveRootId || defaultTestRootFolderId}
                            onChange={e => setDriveRootInput(e.target.value)}
                            placeholder="معرّف مجلد الاختبار المأذون"
                            className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px]"
                          />
                        </label>
                        <label className="text-[11px] font-bold text-slate-700">
                          هوية حساب Google (OIDC iss|sub)
                          <input
                            type="text"
                            dir="ltr"
                            data-testid="upgrade-drive-subject-input"
                            value={order.driveOauthSubject || driveSubjectInput}
                            onChange={e => setDriveSubjectInput(e.target.value)}
                            className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px]"
                          />
                        </label>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {needsBindingOrResume && (
                        <>
                          <button
                            type="button"
                            data-testid="upgrade-bind-drive-btn"
                            disabled={provisionDriveMutation.isPending}
                            onClick={() => void handleProvisionDriveWorkspace(order, Boolean(order.driveRootId))}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                          >
                            {provisionDriveMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                            {order.driveRootId ? "إعادة الاتصال والاستئناف دون تكرار" : "ربط وتهيئة مجلدات Drive (4/4)"}
                          </button>
                          <button
                            type="button"
                            data-testid="upgrade-deny-drive-btn"
                            disabled={denyDriveConsentMutation.isPending}
                            onClick={() => void handleDenyDriveConsent(order)}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            رفض الإذن (متابعة PDF فقط)
                          </button>
                        </>
                      )}
                      {driveFolders.length > 0 && (
                        <>
                          <button
                            type="button"
                            data-testid="upgrade-readback-drive-btn"
                            onClick={() => void handleVerifyDriveReadback(order)}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-[11px] font-bold text-teal-900 hover:bg-teal-100"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            إعادة قراءة المجلدات ({driveFolders.length}/4)
                          </button>
                          {!needsBindingOrResume && (
                            <button
                              type="button"
                              data-testid="upgrade-partial-revoke-btn"
                              disabled={revokeDriveBindingMutation.isPending}
                              onClick={() => void handlePartialRevokeDrive(order)}
                              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                            >
                              <ShieldOff className="h-3.5 w-3.5" />
                              تسجيل سحب إذن جزئي
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {driveFolders.length > 0 && (
                      <ul
                        data-testid="upgrade-bound-folders-list"
                        className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/80 text-[11px]"
                      >
                        {driveFolders.map(folder => (
                          <li key={folder.path} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
                            <span className="font-semibold text-slate-800">{folder.path}</span>
                            <span className="flex items-center gap-2 font-mono text-[10px] text-teal-800" dir="ltr">
                              <span>{folder.folderId}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-sans font-bold ${
                                  folder.verifiedByDriveReadback
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-amber-100 text-amber-900"
                                }`}
                              >
                                {folder.verifiedByDriveReadback ? "موثّق بالقراءة" : "بانتظار الاستئناف"}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Editable Manual-Only WhatsApp Draft (NEVER auto-dispatched or auto-published) */}
                <div className="space-y-1.5 rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={`wa-draft-${order.orderRef}`}
                      className="text-[11px] font-bold text-emerald-950"
                    >
                      مسودة رسالة واتساب (قابلة للتعديل — لا تُرسل تلقائيًا أبدًا)
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleCopyWhatsAppDraft(order)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-[11px] font-bold text-emerald-900 hover:bg-emerald-100"
                    >
                      {copiedRef === order.orderRef ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedRef === order.orderRef ? "تم نسخ المسودة" : "نسخ مسودة واتساب (يدوي فقط)"}
                    </button>
                  </div>
                  <textarea
                    id={`wa-draft-${order.orderRef}`}
                    data-testid="upgrade-whatsapp-draft-input"
                    rows={2}
                    value={draftMsg}
                    onChange={e =>
                      setWhatsAppDraftByOrder(prev => ({ ...prev, [order.orderRef]: e.target.value }))
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

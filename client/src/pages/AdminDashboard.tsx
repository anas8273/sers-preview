/**
 * لوحة تحكم المدير - مراجعة ملفات الإنجاز + إدارة القوالب + طلبات الترقية + معلومات النظام
 */
import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { safeExternalHttpUrl, safeImageSrc } from "@/lib/safe-url";
import { normalizeArabicText } from "@/lib/data";
import { LegacyUploadNotice } from "@/components/LegacyUploadNotice";
import { ROLE_PACK_ALIAS_REGISTRY, ROLE_PACK_LIST } from "@shared/role-pack-registry";
import { toast } from "sonner";
import {
  ArrowLeft, CheckCircle, XCircle, Clock, Eye, FileText,
  Search, Loader2, MessageSquare,
  Users, ShieldCheck, ThumbsUp, ThumbsDown,
  Palette, FolderOpen, Settings, ChevronLeft,
  ChevronRight, Menu, X, Plus, Trash2, Edit3, Save, ToggleLeft,
  ToggleRight, Star, AlertTriangle, Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

const STATUS_MAP: Record<string, { label: string; color: string; icon: any; bg: string }> = {
  draft: { label: "مسودة", color: "#6B7280", icon: FileText, bg: "bg-gray-100 text-gray-600" },
  submitted: { label: "مقدّم للمراجعة", color: "#2563EB", icon: Clock, bg: "bg-blue-100 text-blue-700" },
  reviewed: { label: "تمت المراجعة", color: "#CA8A04", icon: Eye, bg: "bg-amber-100 text-amber-700" },
  approved: { label: "معتمد", color: "#16A34A", icon: CheckCircle, bg: "bg-teal-100 text-teal-700" },
  rejected: { label: "مرفوض", color: "#DC2626", icon: XCircle, bg: "bg-red-100 text-red-600" },
};

const ROLE_LABELS_AR: Record<string, string> = {
  admin: "مدير النظام",
  owner: "مالك المدرسة",
  user: "مستخدم",
  member: "عضو",
  reviewer: "مراجع",
  viewer: "مشاهد",
  staff: "مختص التنفيذ",
};

const LEGACY_JOB_TITLES: Record<string, string> = {
  teacher: "معلم / معلمة",
  principal: "مدير / مديرة مدرسة",
  vice_principal: "وكيل / وكيلة مدرسة",
  counselor: "موجه / موجهة طلابي",
  health_counselor: "موجه / موجهة صحي",
  supervisor: "مشرف / مشرفة تربوي",
  librarian: "أمين / أمينة مصادر تعلم",
  kindergarten: "معلمة رياض أطفال",
  special_ed: "معلم / معلمة تربية خاصة",
  admin_assistant: "مساعد / مساعدة إداري",
  activity_leader: "رائد / رائدة نشاط طلابي",
  gifted_coordinator: "منسق / منسقة رعاية الموهوبين",
  lab_technician: "محضّر / محضّرة مختبر",
};

const CANONICAL_JOB_TITLES: Record<string, string> = {
  ...LEGACY_JOB_TITLES,
  ...Object.fromEntries(ROLE_PACK_LIST.map(pack => [pack.id, pack.titleAr])),
  ...Object.fromEntries(
    Object.entries(ROLE_PACK_ALIAS_REGISTRY).map(([aliasId, pack]) => [aliasId, pack.titleAr]),
  ),
};

const PERSONAL_INFO_LABELS_AR: Record<string, string> = {
  fullName: "الاسم الكامل",
  name: "الاسم",
  jobTitle: "المسمى الوظيفي",
  role: "الدور الوظيفي",
  schoolName: "اسم المدرسة",
  school: "المدرسة",
  educationDepartment: "إدارة التعليم",
  department: "الإدارة التعليمية",
  office: "مكتب التعليم",
  specialization: "التخصص",
  major: "التخصص",
  subject: "المادة الدراسية",
  stage: "المرحلة التعليمية",
  grade: "الصف الدراسي",
  yearsOfExperience: "سنوات الخبرة",
  experience: "الخبرة",
  qualification: "المؤهل العلمي",
  degree: "المؤهل",
  email: "البريد الإلكتروني",
  phone: "رقم الجوال",
  mobile: "رقم الجوال",
  city: "المدينة",
  region: "المنطقة",
  gender: "الفئة",
  academicYear: "العام الدراسي",
  semester: "الفصل الدراسي",
  employeeNumber: "الرقم الوظيفي",
  nationalId: "الهوية / السجل",
  licenseNumber: "رقم الرخصة المهنية",
  rank: "الرتبة التعليمية",
  bio: "نبذة مهنية",
  summary: "الملخص المهني",
  vision: "الرؤية المهنية",
  mission: "الرسالة المهنية",
  goals: "الأهداف المهنية",
  performanceModelVersion: "إصدار نموذج الأداء الوظيفي",
  modelVersion: "إصدار النموذج",
  updatedAt: "آخر تحديث",
};

const LAYOUT_TYPE_LABELS_AR: Record<string, string> = {
  "dark-header-table": "ترويسة داكنة + جدول",
  "dark-header-simple": "ترويسة داكنة + بسيط",
  "white-header-classic": "أبيض كلاسيكي",
  "white-header-sidebar": "أبيض + شريط جانبي",
  "white-header-light": "أبيض + خلفية فاتحة",
  "white-header-multi": "أبيض + أعمدة متعددة",
  "minimal-clean": "بسيط ونظيف",
};

const FIELD_STYLE_LABELS_AR: Record<string, string> = {
  table: "جدول",
  fieldset: "حقول مؤطرة",
  underlined: "خط سفلي",
  cards: "بطاقات",
  minimal: "بسيط",
};

const TITLE_STYLE_LABELS_AR: Record<string, string> = {
  rounded: "مستدير",
  "full-width": "عرض كامل",
  bordered: "مؤطر",
  underlined: "خط سفلي",
  badge: "شارة",
  simple: "بسيط",
};

const SIGNATURE_STYLE_LABELS_AR: Record<string, string> = {
  dotted: "منقط",
  solid: "خط متصل",
  boxed: "مربع",
  lined: "خط رفيع",
  stamped: "ختم مزدوج",
};

const FOOTER_STYLE_LABELS_AR: Record<string, string> = {
  gradient: "تدرج",
  solid: "لون موحد",
  line: "خط فقط",
  none: "بدون تذييل",
};

export const UPGRADE_STATUS_LABEL: Record<string, string> = {
  draft_confirmed: "مؤكد مبدئيًا",
  awaiting_drive_binding: "بانتظار ربط Google Drive",
  drive_synced: "تمت مزامنة Drive",
  queued_staff: "في قائمة الانتظار",
  assigned: "مُسنَد لمختص",
  missing_info_requested: "بانتظار استكمال نواقص",
  sites_assembly_in_progress: "تجميع Google Sites يدويًا",
  proof_ready_for_owner: "بروفة بانتظار اعتماد المستفيد",
  approved_by_owner: "معتمد من المستفيد",
  delivered: "تم التسليم",
  access_cleaned_up: "تم التسليم وتنظيف الصلاحيات",
};

export function formatAdminRoleLabel(role?: string | null): string {
  if (!role) return "مستخدم";
  return ROLE_LABELS_AR[role.toLowerCase()] ?? "مستخدم";
}

export function formatAdminJobTitle(jobId?: string | null, fallback?: string | null): string {
  if (jobId && CANONICAL_JOB_TITLES[jobId]) {
    return CANONICAL_JOB_TITLES[jobId];
  }
  if (fallback && CANONICAL_JOB_TITLES[fallback]) {
    return CANONICAL_JOB_TITLES[fallback];
  }
  if (fallback && fallback.trim()) {
    return fallback.trim();
  }
  return "غير محدد";
}

export function formatAdminPersonalInfoKey(key: string): string {
  if (PERSONAL_INFO_LABELS_AR[key]) return PERSONAL_INFO_LABELS_AR[key];
  const normalized = key.trim().toLowerCase();
  for (const [k, label] of Object.entries(PERSONAL_INFO_LABELS_AR)) {
    if (k.toLowerCase() === normalized) return label;
  }
  return "بيان إضافي";
}

export function formatAdminTemplateLayoutBadge(
  kind: "layoutType" | "fieldStyle" | "titleStyle" | "signatureStyle" | "footerStyle",
  value: string,
): string {
  const maps = {
    layoutType: LAYOUT_TYPE_LABELS_AR,
    fieldStyle: FIELD_STYLE_LABELS_AR,
    titleStyle: TITLE_STYLE_LABELS_AR,
    signatureStyle: SIGNATURE_STYLE_LABELS_AR,
    footerStyle: FOOTER_STYLE_LABELS_AR,
  } as const;
  return maps[kind][value] ?? "مخصّص";
}

export function formatUpgradeHistoryEntry(entry: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return "";
  if (UPGRADE_STATUS_LABEL[trimmed]) return UPGRADE_STATUS_LABEL[trimmed];
  return trimmed.replace(
    /\b(draft_confirmed|awaiting_drive_binding|drive_synced|queued_staff|assigned|missing_info_requested|sites_assembly_in_progress|proof_ready_for_owner|approved_by_owner|delivered|access_cleaned_up)\b/g,
    match => UPGRADE_STATUS_LABEL[match] ?? match,
  );
}

/**
 * Enforces strict `https://` URLs for upgrade proof previews (rejecting plaintext `http://`,
 * `javascript:`, `proof://`, and malformed URLs).
 */
export function validateStrictHttpsProofUrl(raw: string): string | null {
  const safe = safeExternalHttpUrl(raw);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    return parsed.protocol === "https:" ? safe : null;
  } catch {
    return null;
  }
}

type AdminTab = "portfolios" | "templates" | "upgrade-orders" | "settings";

interface TemplateFormData {
  name: string;
  description: string;
  headerBg: string;
  headerText: string;
  accent: string;
  borderColor: string;
  bodyBg: string;
  fontFamily: string;
  coverImageUrl: string;
  logoUrl: string;
  isDefault: boolean;
  sortOrder: number;
  layoutType: string;
  fieldStyle: string;
  titleStyle: string;
  signatureStyle: string;
  footerStyle: string;
}

const DEFAULT_TEMPLATE_FORM_DATA: TemplateFormData = {
  name: "",
  description: "",
  headerBg: "linear-gradient(135deg, #059669, #047857)",
  headerText: "#ffffff",
  accent: "#059669",
  borderColor: "#e5e7eb",
  bodyBg: "#ffffff",
  fontFamily: "'Cairo', 'Tajawal', sans-serif",
  coverImageUrl: "",
  logoUrl: "",
  isDefault: false,
  sortOrder: 0,
  layoutType: "dark-header-table",
  fieldStyle: "table",
  titleStyle: "rounded",
  signatureStyle: "dotted",
  footerStyle: "gradient",
};

interface TemplateFormProps {
  formData: TemplateFormData;
  setFormData: Dispatch<SetStateAction<TemplateFormData>>;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel: string;
  isSubmitting: boolean;
  headingId: string;
}

/**
 * P1-21: Hoisted to module scope so typing in any input never unmounts/remounts the form
 * and never kicks keyboard focus out of fields on keystrokes.
 */
function TemplateForm({
  formData,
  setFormData,
  onSubmit,
  onCancel,
  submitLabel,
  isSubmitting,
  headingId,
}: TemplateFormProps) {
  const uid = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

  const idFor = (field: string) => `${uid}-${field}`;
  const safeCoverPreview = formData.coverImageUrl ? safeImageSrc(formData.coverImageUrl) : null;
  const safeLogoPreview = formData.logoUrl ? safeImageSrc(formData.logoUrl) : null;

  return (
    <form
      aria-labelledby={headingId}
      onSubmit={e => {
        e.preventDefault();
        onSubmit();
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label htmlFor={idFor("name")} className="block text-sm font-medium text-gray-700 mb-1">
            اسم القالب <span aria-hidden="true">*</span>
          </label>
          <input
            ref={nameInputRef}
            id={idFor("name")}
            name="name"
            required
            value={formData.name}
            onChange={e => setFormData(p => ({ ...p, name: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
          />
        </div>
        <div>
          <label htmlFor={idFor("description")} className="block text-sm font-medium text-gray-700 mb-1">
            الوصف
          </label>
          <input
            id={idFor("description")}
            name="description"
            value={formData.description}
            onChange={e => setFormData(p => ({ ...p, description: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <div>
          <label htmlFor={idFor("headerBg")} className="block text-sm font-medium text-gray-700 mb-1">
            خلفية الرأس
          </label>
          <input
            id={idFor("headerBg")}
            name="headerBg"
            dir="ltr"
            value={formData.headerBg}
            onChange={e => setFormData(p => ({ ...p, headerBg: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
          />
        </div>
        <div>
          <label htmlFor={idFor("headerText")} className="block text-sm font-medium text-gray-700 mb-1">
            نص الرأس
          </label>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="منتقي لون نص الرأس"
              value={formData.headerText}
              onChange={e => setFormData(p => ({ ...p, headerText: e.target.value }))}
              className="w-10 h-10 rounded border cursor-pointer"
            />
            <input
              id={idFor("headerText")}
              name="headerText"
              dir="ltr"
              value={formData.headerText}
              onChange={e => setFormData(p => ({ ...p, headerText: e.target.value }))}
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
        </div>
        <div>
          <label htmlFor={idFor("accent")} className="block text-sm font-medium text-gray-700 mb-1">
            اللون الرئيسي
          </label>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="منتقي اللون الرئيسي"
              value={formData.accent}
              onChange={e => setFormData(p => ({ ...p, accent: e.target.value }))}
              className="w-10 h-10 rounded border cursor-pointer"
            />
            <input
              id={idFor("accent")}
              name="accent"
              dir="ltr"
              value={formData.accent}
              onChange={e => setFormData(p => ({ ...p, accent: e.target.value }))}
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
        </div>
        <div>
          <label htmlFor={idFor("borderColor")} className="block text-sm font-medium text-gray-700 mb-1">
            لون الحدود
          </label>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="منتقي لون الحدود"
              value={formData.borderColor}
              onChange={e => setFormData(p => ({ ...p, borderColor: e.target.value }))}
              className="w-10 h-10 rounded border cursor-pointer"
            />
            <input
              id={idFor("borderColor")}
              name="borderColor"
              dir="ltr"
              value={formData.borderColor}
              onChange={e => setFormData(p => ({ ...p, borderColor: e.target.value }))}
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
        </div>
        <div>
          <label htmlFor={idFor("bodyBg")} className="block text-sm font-medium text-gray-700 mb-1">
            خلفية المحتوى
          </label>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="منتقي لون خلفية المحتوى"
              value={formData.bodyBg}
              onChange={e => setFormData(p => ({ ...p, bodyBg: e.target.value }))}
              className="w-10 h-10 rounded border cursor-pointer"
            />
            <input
              id={idFor("bodyBg")}
              name="bodyBg"
              dir="ltr"
              value={formData.bodyBg}
              onChange={e => setFormData(p => ({ ...p, bodyBg: e.target.value }))}
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
        </div>
        <div>
          <label htmlFor={idFor("fontFamily")} className="block text-sm font-medium text-gray-700 mb-1">
            الخط
          </label>
          <input
            id={idFor("fontFamily")}
            name="fontFamily"
            dir="ltr"
            value={formData.fontFamily}
            onChange={e => setFormData(p => ({ ...p, fontFamily: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
          />
        </div>
      </div>

      {/* P1-23: Honest status notice instead of broken dead uploadImage buttons */}
      <LegacyUploadNotice template />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label htmlFor={idFor("coverImageUrl")} className="block text-sm font-medium text-gray-700 mb-1">
            رابط صورة الغلاف (HTTPS آمن)
          </label>
          <div className="flex gap-2 items-center">
            <input
              id={idFor("coverImageUrl")}
              name="coverImageUrl"
              type="url"
              dir="ltr"
              value={formData.coverImageUrl}
              onChange={e => setFormData(p => ({ ...p, coverImageUrl: e.target.value }))}
              placeholder="https://..."
              aria-describedby={idFor("coverHint")}
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
          <p id={idFor("coverHint")} className="mt-1 text-[11px] text-gray-500">
            الرفع المباشر متوقف حاليًا؛ يمكنك إدخال رابط HTTPS موثوق أو الإبقاء على الصورة الحالية.
          </p>
          {formData.coverImageUrl && (
            <div className="mt-2 relative">
              {safeCoverPreview ? (
                <img src={safeCoverPreview} alt="معاينة صورة الغلاف" className="w-full h-20 object-cover rounded-lg border" />
              ) : (
                <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  رابط صورة الغلاف غير آمن أو غير صالح؛ لن تُعرض المعاينة.
                </p>
              )}
              <button
                type="button"
                aria-label="إزالة صورة الغلاف"
                onClick={() => setFormData(p => ({ ...p, coverImageUrl: "" }))}
                className="absolute top-1 left-1 bg-red-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                ×
              </button>
            </div>
          )}
        </div>

        <div>
          <label htmlFor={idFor("logoUrl")} className="block text-sm font-medium text-gray-700 mb-1">
            رابط الشعار (HTTPS آمن)
          </label>
          <div className="flex gap-2 items-center">
            <input
              id={idFor("logoUrl")}
              name="logoUrl"
              type="url"
              dir="ltr"
              value={formData.logoUrl}
              onChange={e => setFormData(p => ({ ...p, logoUrl: e.target.value }))}
              placeholder="https://..."
              aria-describedby={idFor("logoHint")}
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
          <p id={idFor("logoHint")} className="mt-1 text-[11px] text-gray-500">
            الرفع المباشر متوقف حاليًا؛ يمكنك إدخال رابط HTTPS موثوق للشعار.
          </p>
          {formData.logoUrl && (
            <div className="mt-2 flex items-center gap-2">
              {safeLogoPreview ? (
                <img src={safeLogoPreview} alt="معاينة شعار القالب" className="w-12 h-12 object-contain rounded-lg border p-1" />
              ) : (
                <span role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
                  رابط الشعار غير آمن أو غير صالح
                </span>
              )}
              <button
                type="button"
                aria-label="إزالة الشعار"
                onClick={() => setFormData(p => ({ ...p, logoUrl: "" }))}
                className="text-red-600 hover:text-red-700 text-xs font-medium px-2 py-1 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                إزالة
              </button>
            </div>
          )}
        </div>
      </div>

      {/* === التنسيقات الديناميكية === */}
      <fieldset className="border border-teal-200 rounded-xl p-4 bg-teal-50/30">
        <legend className="text-sm font-bold text-teal-800 px-2 flex items-center gap-2">
          <Palette aria-hidden="true" className="w-4 h-4" />
          تنسيق التقرير (الشكل والتخطيط)
        </legend>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mt-2">
          <div>
            <label htmlFor={idFor("layoutType")} className="block text-xs font-medium text-gray-600 mb-1">
              نمط التخطيط
            </label>
            <select
              id={idFor("layoutType")}
              name="layoutType"
              value={formData.layoutType}
              onChange={e => setFormData(p => ({ ...p, layoutType: e.target.value }))}
              className="w-full px-2 py-1.5 rounded-lg border border-gray-200 text-xs bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              {Object.entries(LAYOUT_TYPE_LABELS_AR).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={idFor("fieldStyle")} className="block text-xs font-medium text-gray-600 mb-1">
              نمط الحقول
            </label>
            <select
              id={idFor("fieldStyle")}
              name="fieldStyle"
              value={formData.fieldStyle}
              onChange={e => setFormData(p => ({ ...p, fieldStyle: e.target.value }))}
              className="w-full px-2 py-1.5 rounded-lg border border-gray-200 text-xs bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              {Object.entries(FIELD_STYLE_LABELS_AR).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={idFor("titleStyle")} className="block text-xs font-medium text-gray-600 mb-1">
              نمط العنوان
            </label>
            <select
              id={idFor("titleStyle")}
              name="titleStyle"
              value={formData.titleStyle}
              onChange={e => setFormData(p => ({ ...p, titleStyle: e.target.value }))}
              className="w-full px-2 py-1.5 rounded-lg border border-gray-200 text-xs bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              {Object.entries(TITLE_STYLE_LABELS_AR).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={idFor("signatureStyle")} className="block text-xs font-medium text-gray-600 mb-1">
              نمط التوقيع
            </label>
            <select
              id={idFor("signatureStyle")}
              name="signatureStyle"
              value={formData.signatureStyle}
              onChange={e => setFormData(p => ({ ...p, signatureStyle: e.target.value }))}
              className="w-full px-2 py-1.5 rounded-lg border border-gray-200 text-xs bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              {Object.entries(SIGNATURE_STYLE_LABELS_AR).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={idFor("footerStyle")} className="block text-xs font-medium text-gray-600 mb-1">
              نمط التذييل
            </label>
            <select
              id={idFor("footerStyle")}
              name="footerStyle"
              value={formData.footerStyle}
              onChange={e => setFormData(p => ({ ...p, footerStyle: e.target.value }))}
              className="w-full px-2 py-1.5 rounded-lg border border-gray-200 text-xs bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            >
              {Object.entries(FOOTER_STYLE_LABELS_AR).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
          </div>
        </div>
      </fieldset>

      {/* معاينة مباشرة للقالب */}
      <figure className="border rounded-xl overflow-hidden">
        <figcaption className="text-xs font-bold text-gray-500 px-3 py-2 bg-gray-50 border-b flex items-center gap-1.5">
          <Eye aria-hidden="true" className="w-3.5 h-3.5" />
          معاينة مباشرة — تتغير فورًا عند تعديل الخيارات
        </figcaption>
        <div style={{ background: formData.headerBg, color: formData.headerText, padding: "1.25rem 1.5rem", direction: "rtl", position: "relative" }}>
          {formData.layoutType.includes("sidebar") && (
            <div style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: "6px", background: formData.accent }} />
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "0.6rem", opacity: 0.75, marginBottom: "2px" }}>ترويسة مخصّصة (SERS)</div>
              <div style={{ fontSize: "0.7rem", fontWeight: 700 }}>اسم المدرسة / الجهة التعليمية</div>
              <div style={{ fontSize: "0.55rem", opacity: 0.75 }}>تُملأ بيانات الترويسة حسب تفويض المدرسة</div>
            </div>
            <div style={{ width: "32px", height: "32px", borderRadius: "50%", background: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.6rem", fontWeight: 700 }}>شعار</div>
          </div>
        </div>
        <div style={{ padding: "0.75rem 1.5rem", backgroundColor: formData.bodyBg, direction: "rtl" }}>
          {formData.titleStyle === "rounded" && (
            <div style={{ background: formData.accent, color: "#fff", padding: "4px 14px", borderRadius: "9999px", display: "inline-block", fontSize: "0.65rem", fontWeight: 700 }}>بيانات الموظف</div>
          )}
          {formData.titleStyle === "full-width" && (
            <div style={{ background: formData.accent, color: "#fff", padding: "4px 14px", fontSize: "0.65rem", fontWeight: 700, borderRadius: "4px" }}>بيانات الموظف</div>
          )}
          {formData.titleStyle === "bordered" && (
            <div style={{ border: `2px solid ${formData.accent}`, color: formData.accent, padding: "4px 14px", fontSize: "0.65rem", fontWeight: 700, borderRadius: "6px", display: "inline-block" }}>بيانات الموظف</div>
          )}
          {formData.titleStyle === "underlined" && (
            <div style={{ color: formData.accent, padding: "4px 0", fontSize: "0.65rem", fontWeight: 700, borderBottom: `2px solid ${formData.accent}`, display: "inline-block" }}>بيانات الموظف</div>
          )}
          {formData.titleStyle === "badge" && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <div style={{ width: "4px", height: "16px", background: formData.accent, borderRadius: "2px" }} />
              <span style={{ color: formData.accent, fontSize: "0.65rem", fontWeight: 700 }}>بيانات الموظف</span>
            </div>
          )}
          {formData.titleStyle === "simple" && (
            <div style={{ color: formData.accent, fontSize: "0.65rem", fontWeight: 700 }}>بيانات الموظف</div>
          )}
        </div>
        <div style={{ padding: "0 1.5rem 0.75rem", backgroundColor: formData.bodyBg, direction: "rtl" }}>
          {formData.fieldStyle === "table" && (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.6rem" }}>
              <tbody>
                <tr>
                  <th scope="row" style={{ border: `1px solid ${formData.accent}40`, background: `${formData.accent}10`, padding: "3px 8px", fontWeight: 600, color: formData.accent, width: "30%", textAlign: "right" }}>الاسم</th>
                  <td style={{ border: `1px solid ${formData.accent}40`, padding: "3px 8px" }}>محمد أحمد</td>
                </tr>
                <tr>
                  <th scope="row" style={{ border: `1px solid ${formData.accent}40`, background: `${formData.accent}10`, padding: "3px 8px", fontWeight: 600, color: formData.accent, textAlign: "right" }}>المدرسة</th>
                  <td style={{ border: `1px solid ${formData.accent}40`, padding: "3px 8px" }}>المدرسة النموذجية</td>
                </tr>
              </tbody>
            </table>
          )}
          {formData.fieldStyle === "fieldset" && (
            <div style={{ border: `1px solid ${formData.accent}40`, borderRadius: "6px", padding: "8px" }}>
              <div style={{ display: "flex", gap: "12px", fontSize: "0.6rem" }}>
                <div><span style={{ fontWeight: 600, color: formData.accent }}>الاسم: </span>محمد أحمد</div>
                <div><span style={{ fontWeight: 600, color: formData.accent }}>المدرسة: </span>المدرسة النموذجية</div>
              </div>
            </div>
          )}
          {formData.fieldStyle === "underlined" && (
            <div style={{ display: "flex", gap: "16px", fontSize: "0.6rem" }}>
              <div><span style={{ fontWeight: 600, color: formData.accent }}>الاسم: </span><span style={{ borderBottom: `1px solid ${formData.accent}`, paddingBottom: "1px" }}>محمد أحمد</span></div>
              <div><span style={{ fontWeight: 600, color: formData.accent }}>المدرسة: </span><span style={{ borderBottom: `1px solid ${formData.accent}`, paddingBottom: "1px" }}>المدرسة النموذجية</span></div>
            </div>
          )}
          {formData.fieldStyle === "cards" && (
            <div style={{ display: "flex", gap: "8px", fontSize: "0.6rem" }}>
              <div style={{ flex: 1, background: `${formData.accent}08`, border: `1px solid ${formData.accent}20`, borderRadius: "6px", padding: "6px 8px" }}>
                <div style={{ fontWeight: 600, color: formData.accent, fontSize: "0.5rem", marginBottom: "2px" }}>الاسم</div>
                <div>محمد أحمد</div>
              </div>
              <div style={{ flex: 1, background: `${formData.accent}08`, border: `1px solid ${formData.accent}20`, borderRadius: "6px", padding: "6px 8px" }}>
                <div style={{ fontWeight: 600, color: formData.accent, fontSize: "0.5rem", marginBottom: "2px" }}>المدرسة</div>
                <div>المدرسة النموذجية</div>
              </div>
            </div>
          )}
          {formData.fieldStyle === "minimal" && (
            <div style={{ display: "flex", gap: "16px", fontSize: "0.6rem", color: "#6B7280" }}>
              <div>الاسم: محمد أحمد</div>
              <div>المدرسة: المدرسة النموذجية</div>
            </div>
          )}
        </div>
        <div style={{ padding: "0.5rem 1.5rem 0.75rem", backgroundColor: formData.bodyBg, direction: "rtl", display: "flex", justifyContent: "space-around", gap: "1rem" }}>
          {["dotted", "solid", "boxed", "lined", "stamped"].includes(formData.signatureStyle) && (
            <>
              <div style={{ textAlign: "center", flex: 1, fontSize: "0.55rem" }}>
                <div style={{ color: "#6B7280", marginBottom: "12px" }}>توقيع المقيّم</div>
                {formData.signatureStyle === "dotted" && <div style={{ borderTop: "2px dotted #D1D5DB", paddingTop: "4px" }}>الاسم</div>}
                {formData.signatureStyle === "solid" && <div style={{ borderTop: "2px solid #D1D5DB", paddingTop: "4px" }}>الاسم</div>}
                {formData.signatureStyle === "boxed" && <div style={{ border: `1px solid ${formData.accent}40`, borderRadius: "6px", padding: "8px 4px" }}>الاسم</div>}
                {formData.signatureStyle === "lined" && <div style={{ borderBottom: `1px solid ${formData.accent}`, paddingBottom: "4px" }}>الاسم</div>}
                {formData.signatureStyle === "stamped" && <div style={{ border: `2px solid ${formData.accent}`, borderRadius: "50%", width: "40px", height: "40px", margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.5rem", color: formData.accent }}>ختم</div>}
              </div>
              <div style={{ textAlign: "center", flex: 1, fontSize: "0.55rem" }}>
                <div style={{ color: "#6B7280", marginBottom: "12px" }}>توقيع الموظف</div>
                {formData.signatureStyle === "dotted" && <div style={{ borderTop: "2px dotted #D1D5DB", paddingTop: "4px" }}>الاسم</div>}
                {formData.signatureStyle === "solid" && <div style={{ borderTop: "2px solid #D1D5DB", paddingTop: "4px" }}>الاسم</div>}
                {formData.signatureStyle === "boxed" && <div style={{ border: `1px solid ${formData.accent}40`, borderRadius: "6px", padding: "8px 4px" }}>الاسم</div>}
                {formData.signatureStyle === "lined" && <div style={{ borderBottom: `1px solid ${formData.accent}`, paddingBottom: "4px" }}>الاسم</div>}
                {formData.signatureStyle === "stamped" && <div style={{ border: `2px solid ${formData.accent}`, borderRadius: "50%", width: "40px", height: "40px", margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.5rem", color: formData.accent }}>ختم</div>}
              </div>
            </>
          )}
        </div>
        <div style={{
          padding: "4px 1.5rem",
          fontSize: "0.5rem",
          color: "#9CA3AF",
          ...(formData.footerStyle === "gradient" ? { background: `linear-gradient(to left, ${formData.accent}15, transparent)` } : {}),
          ...(formData.footerStyle === "solid" ? { background: `${formData.accent}10` } : {}),
          ...(formData.footerStyle === "line" ? { borderTop: `1px solid ${formData.borderColor}` } : {}),
          ...(formData.footerStyle === "none" ? { display: "none" } : {}),
        }}>
          SERS - نظام السجلات التعليمية الذكي
        </div>
      </figure>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>إلغاء</Button>
        <Button type="submit" disabled={isSubmitting} className="bg-teal-600 hover:bg-teal-700 gap-1.5">
          {isSubmitting ? <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" /> : <Save aria-hidden="true" className="w-4 h-4" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

// ─── مكون إدارة القوالب المدمج ────────────────────────────
function TemplatesPanel() {
  const createHeadingId = useId();
  const editHeadingId = useId();
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

  const { data: templates, isLoading, refetch } = trpc.templates.listAll.useQuery();
  const createMutation = trpc.templates.create.useMutation({ onSuccess: () => { refetch(); toast.success("تم إنشاء القالب"); } });
  const updateMutation = trpc.templates.update.useMutation({ onSuccess: () => { refetch(); toast.success("تم تحديث القالب"); } });
  const deleteMutation = trpc.templates.delete.useMutation({
    onSuccess: () => {
      refetch();
      setDeleteTarget(null);
      toast.success("تم حذف القالب");
    },
    onError: () => toast.error("تعذر حذف القالب"),
  });
  const seedMutation = trpc.templates.seed.useMutation({ onSuccess: () => { refetch(); toast.success("تم إضافة القوالب الافتراضية"); } });

  const [editingTemplate, setEditingTemplate] = useState<any | null>(null);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string } | null>(null);
  const [formData, setFormData] = useState<TemplateFormData>(DEFAULT_TEMPLATE_FORM_DATA);

  const resetForm = () => {
    setFormData(DEFAULT_TEMPLATE_FORM_DATA);
  };

  const handleCreate = () => {
    if (!formData.name.trim()) {
      toast.error("يرجى إدخال اسم القالب");
      return;
    }
    const { layoutType, fieldStyle, titleStyle, signatureStyle, footerStyle, ...rest } = formData;
    createMutation.mutate({
      ...rest,
      templateLayout: {
        version: 1, pageSize: "A4" as const, direction: "rtl" as const,
        layoutType, fieldStyle, titleStyle, signatureStyle, footerStyle,
        showMoeLogo: true, showSchoolLogo: true, showEvidenceSection: true,
        evidenceDisplay: "mixed", sections: [], footerText: "SERS - نظام السجلات التعليمية الذكي",
        signatureLabels: { right: "المعلم / اسم المعلم", left: "مدير المدرسة / اسم المدير" },
      },
    });
    setShowCreateDialog(false);
    resetForm();
  };

  const handleUpdate = () => {
    if (!editingTemplate) return;
    if (!formData.name.trim()) {
      toast.error("يرجى إدخال اسم القالب");
      return;
    }
    const { layoutType, fieldStyle, titleStyle, signatureStyle, footerStyle, ...rest } = formData;
    updateMutation.mutate({
      id: editingTemplate.id,
      ...rest,
      templateLayout: {
        ...(editingTemplate.templateLayout || {}),
        version: 1, layoutType, fieldStyle, titleStyle, signatureStyle, footerStyle,
      },
    });
    setEditingTemplate(null);
    resetForm();
  };

  const startEdit = (t: any) => {
    const layout = t.templateLayout || {};
    setShowCreateDialog(false);
    setFormData({
      name: t.name,
      description: t.description || "",
      headerBg: t.headerBg,
      headerText: t.headerText,
      accent: t.accent,
      borderColor: t.borderColor,
      bodyBg: t.bodyBg,
      fontFamily: t.fontFamily || "",
      coverImageUrl: t.coverImageUrl || "",
      logoUrl: t.logoUrl || "",
      isDefault: t.isDefault || false,
      sortOrder: t.sortOrder || 0,
      layoutType: layout.layoutType || "dark-header-table",
      fieldStyle: layout.fieldStyle || "table",
      titleStyle: layout.titleStyle || "rounded",
      signatureStyle: layout.signatureStyle || "dotted",
      footerStyle: layout.footerStyle || "gradient",
    });
    setEditingTemplate(t);
  };

  if (isLoading) {
    return (
      <div className="text-center py-16" role="status" aria-live="polite">
        <Loader2 aria-hidden="true" className="w-8 h-8 animate-spin text-teal-600 mx-auto mb-3" />
        <p className="text-sm text-gray-500">جاري تحميل القوالب...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>إدارة القوالب</h2>
          <p className="text-sm text-gray-500 mt-1">إنشاء وتعديل قوالب تصدير PDF</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => seedMutation.mutate()} disabled={seedMutation.isPending}>
            {seedMutation.isPending ? <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" /> : <Star aria-hidden="true" className="w-4 h-4" />}
            <span className="mr-1">قوالب افتراضية</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingTemplate(null);
              resetForm();
              setShowCreateDialog(true);
            }}
            className="bg-teal-600 hover:bg-teal-700 gap-1.5"
          >
            <Plus aria-hidden="true" className="w-4 h-4" />
            إضافة قالب
          </Button>
        </div>
      </div>

      {/* Create Card */}
      {showCreateDialog && (
        <Card className="border-teal-200 shadow-lg">
          <CardHeader className="bg-teal-50/50 border-b">
            <CardTitle id={createHeadingId} className="text-sm flex items-center gap-2">
              <Plus aria-hidden="true" className="w-4 h-4 text-teal-600" />
              إنشاء قالب جديد
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <TemplateForm
              formData={formData}
              setFormData={setFormData}
              onSubmit={handleCreate}
              onCancel={() => {
                setShowCreateDialog(false);
                resetForm();
              }}
              submitLabel="إنشاء القالب"
              isSubmitting={createMutation.isPending}
              headingId={createHeadingId}
            />
          </CardContent>
        </Card>
      )}

      {/* Edit Card */}
      {editingTemplate && (
        <Card className="border-blue-200 shadow-lg">
          <CardHeader className="bg-blue-50/50 border-b">
            <CardTitle id={editHeadingId} className="text-sm flex items-center gap-2">
              <Edit3 aria-hidden="true" className="w-4 h-4 text-blue-600" />
              تعديل القالب: {editingTemplate.name}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <TemplateForm
              formData={formData}
              setFormData={setFormData}
              onSubmit={handleUpdate}
              onCancel={() => {
                setEditingTemplate(null);
                resetForm();
              }}
              submitLabel="حفظ التعديلات"
              isSubmitting={updateMutation.isPending}
              headingId={editHeadingId}
            />
          </CardContent>
        </Card>
      )}

      {/* Templates List */}
      {!templates || templates.length === 0 ? (
        <div className="text-center py-16">
          <Palette aria-hidden="true" className="w-12 h-12 text-gray-300 mx-auto mb-4" />
          <p className="text-gray-500 mb-4">لا توجد قوالب حتى الآن</p>
          <Button type="button" variant="outline" onClick={() => seedMutation.mutate()} disabled={seedMutation.isPending}>
            إضافة القوالب الافتراضية
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {templates.map((t: any) => (
            <Card key={t.id} className={`border-0 shadow-sm hover:shadow-md transition-all ${!t.isActive ? "opacity-60" : ""}`}>
              <div className="h-16 rounded-t-xl" style={{ background: t.headerBg }}>
                <div className="h-full flex items-center justify-center">
                  <span className="text-sm font-bold" style={{ color: t.headerText }}>{t.name}</span>
                </div>
              </div>
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    {t.isDefault && <Badge className="bg-amber-100 text-amber-700 text-[10px]">افتراضي</Badge>}
                    <Badge className={t.isActive ? "bg-teal-100 text-teal-700 text-[10px]" : "bg-gray-100 text-gray-500 text-[10px]"}>
                      {t.isActive ? "نشط" : "معطل"}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1" aria-hidden="true">
                    <div className="w-4 h-4 rounded-full border" style={{ backgroundColor: t.accent }} />
                    <div className="w-4 h-4 rounded-full border" style={{ backgroundColor: t.borderColor }} />
                  </div>
                </div>
                {t.description && <p className="text-xs text-gray-500 mb-2 line-clamp-2">{t.description}</p>}
                {t.templateLayout && (
                  <div className="flex flex-wrap gap-1 mb-3">
                    {t.templateLayout.layoutType && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-blue-50 text-blue-700 border border-blue-100">
                        {formatAdminTemplateLayoutBadge("layoutType", t.templateLayout.layoutType)}
                      </span>
                    )}
                    {t.templateLayout.fieldStyle && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-purple-50 text-purple-700 border border-purple-100">
                        {formatAdminTemplateLayoutBadge("fieldStyle", t.templateLayout.fieldStyle)}
                      </span>
                    )}
                    {t.templateLayout.titleStyle && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-50 text-amber-700 border border-amber-100">
                        {formatAdminTemplateLayoutBadge("titleStyle", t.templateLayout.titleStyle)}
                      </span>
                    )}
                    {t.templateLayout.signatureStyle && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-50 text-rose-700 border border-rose-100">
                        {formatAdminTemplateLayoutBadge("signatureStyle", t.templateLayout.signatureStyle)}
                      </span>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="flex-1 text-xs h-9"
                    aria-label={`تعديل القالب ${t.name}`}
                    onClick={() => startEdit(t)}
                  >
                    <Edit3 aria-hidden="true" className="w-3 h-3 ml-1" />
                    تعديل
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs h-9 min-w-9"
                    aria-label={t.isActive ? `تعطيل القالب ${t.name}` : `تفعيل القالب ${t.name}`}
                    aria-pressed={Boolean(t.isActive)}
                    onClick={() => updateMutation.mutate({ id: t.id, isActive: !t.isActive })}
                  >
                    {t.isActive ? <ToggleRight aria-hidden="true" className="w-4 h-4 text-teal-600" /> : <ToggleLeft aria-hidden="true" className="w-4 h-4 text-gray-400" />}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs h-9 min-w-9 text-red-600 hover:text-red-700"
                    aria-label={`حذف القالب ${t.name}`}
                    onClick={() => setDeleteTarget({ id: t.id, name: t.name })}
                  >
                    <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Accessible Delete Confirmation Dialog (replaces blocking window.confirm; safe action receives initial focus) */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <DialogContent
          dir="rtl"
          onOpenAutoFocus={e => {
            e.preventDefault();
            cancelDeleteBtnRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>تأكيد حذف القالب</DialogTitle>
            <DialogDescription>
              هل أنت متأكد من حذف القالب «{deleteTarget?.name}»؟ لا يمكن التراجع عن هذا الإجراء بعد التنفيذ.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              ref={cancelDeleteBtnRef}
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate({ id: deleteTarget.id });
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deleteMutation.isPending ? <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin ml-2" /> : null}
              تأكيد الحذف
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── مكون إدارة ملفات الإنجاز ────────────────────────────
function PortfoliosPanel() {
  const { user } = useAuth();
  const searchInputId = useId();
  const searchHintId = useId();
  const reviewNotesId = useId();
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const reviewTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState("");
  const [reviewDialog, setReviewDialog] = useState<{ id: number; action: string; ownerName?: string } | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");
  const [selectedPortfolioId, setSelectedPortfolioId] = useState<number | null>(null);

  const pageSize = 20;

  const { data: portfoliosData, isLoading, refetch } = trpc.admin.portfolios.useQuery(
    { page, limit: pageSize, status: statusFilter },
    { enabled: user?.role === "admin" },
  );

  const reviewMutation = trpc.admin.review.useMutation({
    onSuccess: () => {
      refetch();
      setReviewDialog(null);
      setReviewNotes("");
      toast.success("تم تحديث حالة الملف");
    },
    onError: () => toast.error("فشل تحديث الحالة"),
  });

  const { data: portfolioDetail } = trpc.admin.portfolioDetail.useQuery(
    { id: selectedPortfolioId! },
    { enabled: !!selectedPortfolioId },
  );

  useEffect(() => {
    if (selectedPortfolioId && portfolioDetail) {
      detailHeadingRef.current?.focus();
    }
  }, [selectedPortfolioId, portfolioDetail]);

  const items = portfoliosData?.items || [];
  const total = portfoliosData?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const isPaginated = total > items.length;

  // إحصائيات الصفحة الحالية فقط (الخادم يعيد الإجمالي العام في `total` وعناصر الصفحة الحالية في `items`)
  const pageStats = useMemo(() => {
    const s = { draft: 0, submitted: 0, reviewed: 0, approved: 0, rejected: 0 };
    items.forEach((item: any) => {
      if (item.status in s) (s as any)[item.status]++;
    });
    return s;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = normalizeArabicText(searchQuery);
    if (!q) return items;
    return items.filter((item: any) => {
      const arabicJob = formatAdminJobTitle(item.jobId, item.jobTitle);
      return (
        normalizeArabicText(item.userName || "").includes(q) ||
        normalizeArabicText(item.userEmail || "").includes(q) ||
        normalizeArabicText(item.jobTitle || "").includes(q) ||
        normalizeArabicText(arabicJob).includes(q)
      );
    });
  }, [items, searchQuery]);

  const handleReview = (action: string) => {
    if (!reviewDialog) return;
    reviewMutation.mutate({
      portfolioId: reviewDialog.id,
      status: action as any,
      notes: reviewNotes,
    });
  };

  // عرض تفاصيل ملف إنجاز
  if (selectedPortfolioId && portfolioDetail) {
    const p = portfolioDetail;
    const personalInfo = (p.personalInfo || {}) as Record<string, string>;
    const statusInfo = STATUS_MAP[p.status] || STATUS_MAP.draft;
    return (
      <div>
        <div className="mb-4 flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSelectedPortfolioId(null)}
            className="gap-1.5"
          >
            <ArrowLeft aria-hidden="true" className="w-4 h-4" />
            العودة إلى القائمة
          </Button>
          <Badge className={statusInfo.bg}>{statusInfo.label}</Badge>
        </div>

        <Card className="border-0 shadow-sm mb-4">
          <CardHeader>
            <CardTitle>
              <h2 ref={detailHeadingRef} tabIndex={-1} className="text-sm font-bold focus:outline-none">
                تفاصيل ملف الإنجاز — بيانات المستفيد
              </h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {Object.entries(personalInfo)
                .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== "")
                .map(([key, val]) => (
                  <div key={key} className="bg-gray-50 rounded-lg p-3">
                    <p className="text-[11px] text-gray-500 mb-0.5">{formatAdminPersonalInfoKey(key)}</p>
                    <p className="text-sm font-medium text-gray-900">{String(val) || "—"}</p>
                  </div>
                ))}
              <div className="bg-gray-50 rounded-lg p-3">
                <p className="text-[11px] text-gray-500 mb-0.5">الوظيفة</p>
                <p className="text-sm font-medium text-gray-900">{formatAdminJobTitle(p.jobId, p.jobTitle)}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-3">
                <p className="text-[11px] text-gray-500 mb-0.5">نسبة الإكمال</p>
                <p className="text-sm font-medium text-gray-900">{p.completionPercentage || 0}%</p>
              </div>
            </div>
          </CardContent>
        </Card>

        {(p as any).files && (p as any).files.length > 0 && (
          <Card className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle className="text-sm">الملفات المرفوعة ({(p as any).files.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(p as any).files.map((file: any) => {
                  const safeFileUrl = safeExternalHttpUrl(file.url);
                  if (!safeFileUrl) {
                    return (
                      <div key={file.id} className="flex items-center gap-2 p-3 rounded-lg border bg-gray-50 text-gray-500">
                        <FileText aria-hidden="true" className="w-4 h-4 text-gray-400" />
                        <span className="text-sm truncate">{file.originalName} (رابط غير صالح)</span>
                      </div>
                    );
                  }
                  return (
                    <a
                      key={file.id}
                      href={safeFileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 p-3 rounded-lg border hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                    >
                      <FileText aria-hidden="true" className="w-4 h-4 text-gray-400" />
                      <span className="text-sm truncate">{file.originalName}</span>
                    </a>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* P1-24: إحصائيات واضحة تفرّق بصدق بين الإجمالي العام وأعداد الصفحة الحالية */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center shrink-0">
                <Users aria-hidden="true" className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <div className="text-xl font-bold text-gray-900">{total}</div>
                <p className="text-xs font-medium text-gray-700">
                  {statusFilter ? `إجمالي (${STATUS_MAP[statusFilter]?.label ?? "الفلتر"})` : "إجمالي الملفات"}
                </p>
                <p className="text-[11px] text-gray-500">عبر جميع الصفحات</p>
              </div>
            </CardContent>
          </Card>
          {Object.entries(STATUS_MAP).slice(1, 4).map(([key, val]) => {
            const count = (pageStats as any)[key] || 0;
            const StatusIcon = val.icon;
            return (
              <Card key={key} className="border-0 shadow-sm">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${val.bg.split(" ")[0]}`}>
                    <StatusIcon aria-hidden="true" className={`w-5 h-5 ${val.bg.split(" ")[1]}`} />
                  </div>
                  <div>
                    <div className="text-xl font-bold text-gray-900">{count}</div>
                    <p className="text-xs font-medium text-gray-700">{val.label}</p>
                    <p className="text-[11px] text-gray-500">
                      {isPaginated ? `في الصفحة الحالية (${page})` : `من إجمالي ${items.length}`}
                    </p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
        {isPaginated && (
          <p className="flex items-center gap-1.5 text-xs text-slate-600 px-1">
            <Info aria-hidden="true" className="w-3.5 h-3.5 text-teal-600 shrink-0" />
            <span>
              بطاقات تفصيل الحالات تعرض إحصاءات الصفحة الحالية فقط ({items.length} ملفًا في صفحة {page} من أصل {total} إجمالي).
            </span>
          </p>
        )}
      </div>

      {/* بحث وفلترة */}
      <search aria-label="البحث وتصفية ملفات الإنجاز">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <label htmlFor={searchInputId} className="sr-only">
                  بحث في الصفحة الحالية بالاسم أو البريد أو الوظيفة
                </label>
                <Search aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  id={searchInputId}
                  type="search"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  aria-describedby={searchHintId}
                  placeholder={isPaginated ? `بحث في الصفحة الحالية (${page}) بالاسم أو الوظيفة...` : "بحث بالاسم أو البريد أو الوظيفة..."}
                  className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                />
              </div>
              <div className="flex gap-2 flex-wrap" role="group" aria-label="تصفية حسب حالة الملف">
                <Button
                  type="button"
                  variant={!statusFilter ? "default" : "outline"}
                  size="sm"
                  aria-pressed={!statusFilter}
                  onClick={() => {
                    setStatusFilter(undefined);
                    setPage(1);
                  }}
                >
                  الكل
                </Button>
                {Object.entries(STATUS_MAP).map(([key, val]) => (
                  <Button
                    key={key}
                    type="button"
                    variant={statusFilter === key ? "default" : "outline"}
                    size="sm"
                    aria-pressed={statusFilter === key}
                    onClick={() => {
                      setStatusFilter(key);
                      setPage(1);
                    }}
                  >
                    {val.label}
                  </Button>
                ))}
              </div>
            </div>
            <p id={searchHintId} className="text-[11px] text-gray-500">
              {searchQuery.trim()
                ? `عرض ${filteredItems.length} نتيجة مطابقة داخل الصفحة الحالية (من أصل ${items.length} في هذه الصفحة · الإجمالي الكلي ${total}).`
                : isPaginated
                  ? `البحث النصي يصفّي عناصر الصفحة الحالية (${items.length} من أصل ${total})؛ استخدم أزرار الحالات للتصفية على مستوى الخادم.`
                  : `يعرض ${items.length} من أصل ${total} ملف إنجاز.`}
            </p>
          </CardContent>
        </Card>
      </search>

      {/* قائمة الملفات */}
      {isLoading ? (
        <div className="text-center py-16" role="status" aria-live="polite">
          <Loader2 aria-hidden="true" className="w-8 h-8 animate-spin text-teal-600 mx-auto mb-3" />
          <p className="text-sm text-gray-500">جاري التحميل...</p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="text-center py-16">
          <FileText aria-hidden="true" className="w-12 h-12 text-gray-300 mx-auto mb-4" />
          <p className="text-gray-500">
            {searchQuery.trim() ? "لا توجد نتائج مطابقة في الصفحة الحالية" : "لا توجد ملفات إنجاز"}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item: any) => {
            const statusInfo = STATUS_MAP[item.status] || STATUS_MAP.draft;
            const StatusIcon = statusInfo.icon;
            const ownerName = item.userName || "بدون اسم";
            return (
              <Card key={item.id} className="border-0 shadow-sm hover:shadow-md transition-shadow">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
                        <FileText aria-hidden="true" className="w-5 h-5 text-gray-500" />
                      </div>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedPortfolioId(item.id)}
                          className="text-right font-bold text-gray-900 text-sm hover:text-teal-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 rounded"
                        >
                          {ownerName}
                        </button>
                        <div className="flex items-center gap-3 text-xs text-gray-500 mt-0.5 flex-wrap">
                          <span>{formatAdminJobTitle(item.jobId, item.jobTitle)}</span>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr">{item.userEmail || "—"}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-center hidden sm:block">
                        <p className="text-sm font-bold text-gray-900">{item.completionPercentage || 0}%</p>
                        <p className="text-[10px] text-gray-500">اكتمال</p>
                      </div>
                      <Badge className={statusInfo.bg}>
                        <StatusIcon aria-hidden="true" className="w-3 h-3 ml-1" />
                        {statusInfo.label}
                      </Badge>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9"
                          aria-label={`عرض تفاصيل ملف ${ownerName}`}
                          onClick={() => setSelectedPortfolioId(item.id)}
                        >
                          <Eye aria-hidden="true" className="w-4 h-4" />
                        </Button>
                        {item.status === "submitted" && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-9 w-9 text-teal-600"
                              aria-label={`اعتماد ملف ${ownerName}`}
                              onClick={() => setReviewDialog({ id: item.id, action: "approved", ownerName })}
                            >
                              <ThumbsUp aria-hidden="true" className="w-4 h-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-9 w-9 text-red-500"
                              aria-label={`رفض ملف ${ownerName}`}
                              onClick={() => setReviewDialog({ id: item.id, action: "rejected", ownerName })}
                            >
                              <ThumbsDown aria-hidden="true" className="w-4 h-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {item.reviewNotes && (
                    <div className="mt-3 mr-15 p-2 bg-gray-50 rounded-lg">
                      <p className="text-xs text-gray-600">
                        <MessageSquare aria-hidden="true" className="w-3 h-3 inline ml-1" />
                        {item.reviewNotes}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {total > pageSize && (
        <nav aria-label="التنقل بين صفحات ملفات الإنجاز" className="flex items-center justify-center gap-2 mt-6">
          <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
            السابق
          </Button>
          <span className="text-sm text-gray-600">صفحة {page} من {totalPages}</span>
          <Button type="button" variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
            التالي
          </Button>
        </nav>
      )}

      {/* Review Dialog */}
      <Dialog
        open={!!reviewDialog}
        onOpenChange={open => {
          if (!open) {
            setReviewDialog(null);
            setReviewNotes("");
          }
        }}
      >
        <DialogContent
          dir="rtl"
          onOpenAutoFocus={e => {
            e.preventDefault();
            reviewTextareaRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {reviewDialog?.action === "approved" ? "اعتماد ملف الإنجاز" : "رفض ملف الإنجاز"}
              {reviewDialog?.ownerName ? ` — ${reviewDialog.ownerName}` : ""}
            </DialogTitle>
            <DialogDescription>
              {reviewDialog?.action === "approved"
                ? "هل أنت متأكد من اعتماد هذا الملف؟"
                : "هل أنت متأكد من رفض هذا الملف؟ يرجى إضافة ملاحظات توضيحية."}
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <label htmlFor={reviewNotesId} className="block text-sm font-medium text-gray-700 mb-2">
              ملاحظات المراجعة {reviewDialog?.action === "rejected" ? "(موصى به)" : "(اختياري)"}
            </label>
            <textarea
              ref={reviewTextareaRef}
              id={reviewNotesId}
              value={reviewNotes}
              onChange={e => setReviewNotes(e.target.value)}
              placeholder="أضف ملاحظاتك هنا..."
              rows={3}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setReviewDialog(null);
                setReviewNotes("");
              }}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              onClick={() => handleReview(reviewDialog?.action || "reviewed")}
              disabled={reviewMutation.isPending}
              className={reviewDialog?.action === "approved" ? "bg-teal-600 hover:bg-teal-700" : "bg-red-600 hover:bg-red-700"}
            >
              {reviewMutation.isPending ? <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin ml-2" /> : null}
              {reviewDialog?.action === "approved" ? "اعتماد" : "رفض"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── مكون قائمة طلبات الترقية (Upgrade Orders) ────
interface AdminUpgradeQueueOrder {
  orderId: string;
  orderRef: string;
  track: "pdf_design" | "hybrid_google_sites";
  templateLabel: string;
  schoolContext: string;
  status: string;
  assignedStaff: string;
  driveBindingStatus: "unbound" | "bound_verified";
  ownerProofApproved: boolean;
  accessCleanedUp: boolean;
  missingInfoNote: string;
  history: string[];
}

function UpgradeOrdersQueuePanel({ staffName }: { staffName: string }) {
  const trackId = useId();
  const templateId = useId();
  const schoolId = useId();
  const utils = trpc.useUtils();
  const queueQuery = trpc.upgrade.adminListQueue.useQuery(undefined, { retry: false });
  const createOrderMutation = trpc.upgrade.createOrder.useMutation({
    onSuccess: () => {
      void utils.upgrade.adminListQueue.invalidate();
    },
  });
  const assignMutation = trpc.upgrade.adminAssign.useMutation({
    onSuccess: () => {
      void utils.upgrade.adminListQueue.invalidate();
    },
  });
  const missingInfoMutation = trpc.upgrade.adminRequestMissingInfo.useMutation({
    onSuccess: () => {
      void utils.upgrade.adminListQueue.invalidate();
    },
  });
  const startSitesMutation = trpc.upgrade.adminStartSitesAssembly.useMutation({
    onSuccess: () => {
      void utils.upgrade.adminListQueue.invalidate();
    },
  });
  const submitProofMutation = trpc.upgrade.adminSubmitProof.useMutation({
    onSuccess: () => {
      void utils.upgrade.adminListQueue.invalidate();
    },
  });
  const deliverCleanupMutation = trpc.upgrade.adminDeliverAndCleanup.useMutation({
    onSuccess: () => {
      void utils.upgrade.adminListQueue.invalidate();
    },
  });

  const [newTrack, setNewTrack] = useState<"pdf_design" | "hybrid_google_sites">("hybrid_google_sites");
  const [newTemplate, setNewTemplate] = useState("البطاقة التنظيمية المدرسية");
  const [newSchool, setNewSchool] = useState("");
  const [missingNoteByRef, setMissingNoteByRef] = useState<Record<string, string>>({});
  const [proofRefByOrderId, setProofRefByOrderId] = useState<Record<string, string>>({});

  const orders = useMemo<AdminUpgradeQueueOrder[]>(() => {
    const remote = queueQuery.data ?? [];
    return remote.map(item => ({
      orderId: item.orderId,
      orderRef: item.orderRef,
      track: item.track,
      templateLabel: item.templateLabel,
      schoolContext: item.schoolContext,
      status: item.status,
      assignedStaff: item.assignedStaffId ?? "",
      driveBindingStatus: item.driveBinding ? "bound_verified" : "unbound",
      ownerProofApproved: Boolean(item.proof?.approvedByOwnerId),
      accessCleanedUp: Boolean(item.accessCleanup?.cleanedUp),
      missingInfoNote: item.missingInfoRequests?.[item.missingInfoRequests.length - 1]?.messageAr ?? "",
      history: (item.statusHistory ?? []).map(entry =>
        formatUpgradeHistoryEntry(entry.noteAr || entry.status),
      ),
    }));
  }, [queueQuery.data]);

  const addQueueOrder = async () => {
    if (!newSchool.trim()) {
      toast.error("أدخل سياق المدرسة قبل تسجيل الطلب");
      return;
    }
    try {
      const res = await createOrderMutation.mutateAsync({
        schoolContext: newSchool.trim(),
        track: newTrack,
        designId: "upg-moe-card",
        templateLabel: newTemplate.trim() || "البطاقة التنظيمية المدرسية",
        sourceWorkIds: [1],
        userConfirmed: true,
      });
      setNewSchool("");
      toast.success(`أُضيف الطلب ${res.order.orderRef} إلى قائمة متابعة فريق الترقية`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل الطلب في قاعدة البيانات");
    }
  };

  const runAdminAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    try {
      await fn();
      toast.success(successMsg);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تنفيذ الإجراء على الطلب");
    }
  };

  return (
    <div className="space-y-6" data-testid="admin-upgrade-orders-panel">
      <div>
        <h2 className="text-xl font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
          قائمة طلبات الترقية والخدمة الإلكترونية الهجينة
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          إدارة طلبات التصميم (PDF) وخدمة Google Sites الهجينة: ربط Google Drive بحساب المستفيد الأصلي، التجميع اليدوي، اعتماد البروفة حصريًا من المستفيد، وتنظيف صلاحيات الوصول بعد التسليم.
        </p>
      </div>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Settings aria-hidden="true" className="w-4 h-4 text-teal-600" />
            ضوابط الخدمة الهجينة وحماية هوية Google Drive
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs text-slate-700">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-teal-100 bg-teal-50/60 p-3">
              <p className="font-bold text-teal-900">1. ربط Drive مقفل بالهوية (iss|sub)</p>
              <p className="mt-1 leading-5">يُمنع الاستئناف على حساب Google مختلف وسط النقل، ويظل التنزيل الشخصي اليدوي متاحًا دون Drive.</p>
            </div>
            <div className="rounded-xl border border-amber-100 bg-amber-50/60 p-3">
              <p className="font-bold text-amber-900">2. اعتماد البروفة حصري للمستفيد</p>
              <p className="mt-1 leading-5">لا يمكن لفريق التنفيذ تسليم الطلب أو اعتماد البروفة نيابةً عن صاحب الملف.</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="font-bold text-slate-900">3. مسودة واتساب مختصرة فقط</p>
              <p className="mt-1 leading-5">تحتوي المسودة على مرجع الطلب واسم القالب فقط ويُرسلها المستخدم بإرادته دون إرسال تلقائي.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 pt-2 border-t border-slate-100 items-end">
            <div>
              <label htmlFor={trackId} className="block text-[11px] font-medium text-slate-600 mb-1">
                مسار الترقية
              </label>
              <select
                id={trackId}
                value={newTrack}
                onChange={e => setNewTrack(e.target.value as "pdf_design" | "hybrid_google_sites")}
                className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              >
                <option value="hybrid_google_sites">خدمة Google Sites الهجينة</option>
                <option value="pdf_design">طلب تصميم PDF احترافي</option>
              </select>
            </div>
            <div>
              <label htmlFor={templateId} className="block text-[11px] font-medium text-slate-600 mb-1">
                اسم القالب
              </label>
              <input
                id={templateId}
                type="text"
                value={newTemplate}
                onChange={e => setNewTemplate(e.target.value)}
                placeholder="اسم القالب..."
                className="w-full rounded-lg border border-gray-200 px-2.5 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              />
            </div>
            <div>
              <label htmlFor={schoolId} className="block text-[11px] font-medium text-slate-600 mb-1">
                سياق المدرسة
              </label>
              <input
                id={schoolId}
                type="text"
                value={newSchool}
                onChange={e => setNewSchool(e.target.value)}
                placeholder="سياق المدرسة..."
                className="w-full rounded-lg border border-gray-200 px-2.5 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              />
            </div>
            <Button
              type="button"
              size="sm"
              disabled={createOrderMutation.isPending}
              onClick={() => void addQueueOrder()}
              className="bg-teal-600 hover:bg-teal-700 text-xs h-9"
            >
              {createOrderMutation.isPending ? <Loader2 aria-hidden="true" className="w-3.5 h-3.5 ml-1 animate-spin" /> : <Plus aria-hidden="true" className="w-3.5 h-3.5 ml-1" />}
              تسجيل طلب في القائمة
            </Button>
          </div>
        </CardContent>
      </Card>

      {queueQuery.isLoading ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-10 text-center text-sm text-gray-500" role="status" aria-live="polite">
            <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-teal-600 mx-auto mb-2" />
            جاري تحميل طلبات الترقية من قاعدة البيانات...
          </CardContent>
        </Card>
      ) : orders.length === 0 ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-10 text-center text-sm text-gray-500">
            لا توجد طلبات ترقية مفتوحة في قائمة العمل الحالية.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {orders.map(order => {
            const waText = `مرجع الطلب: ${order.orderRef} | القالب: ${order.templateLabel}`;
            const proofReference = (proofRefByOrderId[order.orderId] ?? "").trim();
            return (
              <Card key={order.orderId} className="border-0 shadow-sm">
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-teal-800">{order.orderRef}</span>
                        <Badge variant="outline" className="text-[11px]">
                          {order.track === "hybrid_google_sites" ? "Google Sites هجين" : "تصميم PDF"}
                        </Badge>
                        <Badge className="bg-teal-50 text-teal-800 text-[11px]">
                          {UPGRADE_STATUS_LABEL[order.status] ?? "قيد المعالجة"}
                        </Badge>
                      </div>
                      <p className="text-sm font-bold text-gray-900 mt-1">{order.templateLabel}</p>
                      <p className="text-xs text-gray-500">
                        السياق: {order.schoolContext} · المختص: {order.assignedStaff || "غير مسند"} · ربط Drive: {order.driveBindingStatus === "bound_verified" ? "مربوط وموثّق" : "غير مربوط"} · تنظيف الوصول: {order.accessCleanedUp ? "مكتمل" : "بانتظار التسليم"}
                      </p>
                    </div>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(waText)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                    >
                      مسودة واتساب مختصرة (يدوية)
                    </a>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-xs"
                      disabled={assignMutation.isPending}
                      onClick={() =>
                        void runAdminAction(
                          () => assignMutation.mutateAsync({ orderId: order.orderId, staffLabel: staffName }),
                          `تم إسناد الطلب ${order.orderRef} إلى ${staffName}`,
                        )
                      }
                    >
                      إسناد لي
                    </Button>
                    {order.track === "hybrid_google_sites" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="text-xs"
                        disabled={startSitesMutation.isPending}
                        onClick={() =>
                          void runAdminAction(
                            () => startSitesMutation.mutateAsync({ orderId: order.orderId }),
                            `بدأ التجميع اليدوي على Google Sites للطلب ${order.orderRef}`,
                          )
                        }
                      >
                        تجميع Google Sites يدويًا
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={!order.ownerProofApproved || deliverCleanupMutation.isPending}
                      className="bg-teal-700 hover:bg-teal-800 text-xs"
                      onClick={() =>
                        void runAdminAction(
                          () => deliverCleanupMutation.mutateAsync({ orderId: order.orderId }),
                          `تم التسليم النهائي وتنظيف صلاحيات التنفيذ للطلب ${order.orderRef}`,
                        )
                      }
                    >
                      تسليم وتنظيف الصلاحيات
                    </Button>
                  </div>

                  {/* P1-24: Real proof preview reference input instead of fake hardcoded proof:// stub */}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="url"
                      dir="ltr"
                      aria-label={`رابط معاينة البروفة للطلب ${order.orderRef}`}
                      value={proofRefByOrderId[order.orderId] ?? ""}
                      onChange={e =>
                        setProofRefByOrderId(prev => ({ ...prev, [order.orderId]: e.target.value }))
                      }
                      placeholder="https://... (رابط معاينة البروفة الفعلي)"
                      className="flex-1 min-w-[220px] rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-xs"
                      disabled={submitProofMutation.isPending}
                      onClick={() => {
                        const validatedProofUrl = validateStrictHttpsProofUrl(proofReference);
                        if (!validatedProofUrl) {
                          toast.error("أدخل رابط HTTPS صحيحًا لمعاينة البروفة قبل الإرسال للمستفيد");
                          return;
                        }
                        void runAdminAction(
                          async () => {
                            await submitProofMutation.mutateAsync({
                              orderId: order.orderId,
                              previewReference: validatedProofUrl,
                            });
                            setProofRefByOrderId(prev => ({ ...prev, [order.orderId]: "" }));
                          },
                          `أُرسلت البروفة لمراجعة واعتماد المستفيد حصريًا (${order.orderRef})`,
                        );
                      }}
                    >
                      إرسال بروفة للمستفيد
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={`ملاحظة استكمال نواقص للطلب ${order.orderRef}`}
                      value={missingNoteByRef[order.orderRef] ?? ""}
                      onChange={e => setMissingNoteByRef(prev => ({ ...prev, [order.orderRef]: e.target.value }))}
                      placeholder="ملاحظة استكمال نواقص للمستفيد..."
                      className="flex-1 min-w-[200px] rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-xs"
                      disabled={missingInfoMutation.isPending}
                      onClick={() => {
                        const note = (missingNoteByRef[order.orderRef] ?? "").trim();
                        if (!note) {
                          toast.error("اكتب ملاحظة النواقص المطلوبة أولًا");
                          return;
                        }
                        void runAdminAction(
                          async () => {
                            await missingInfoMutation.mutateAsync({ orderId: order.orderId, messageAr: note });
                            setMissingNoteByRef(prev => ({ ...prev, [order.orderRef]: "" }));
                          },
                          `تم إرسال طلب استكمال النواقص للطلب ${order.orderRef}`,
                        );
                      }}
                    >
                      طلب استكمال نواقص
                    </Button>
                  </div>

                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    <span className="font-bold text-slate-800">سجل الحالة: </span>
                    {order.history
                      .map(entry => UPGRADE_STATUS_LABEL[entry] ?? formatUpgradeHistoryEntry(entry))
                      .join(" ← ")}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── مكون معلومات وصلاحيات النظام (للقراءة فقط — P1-24) ────
function SettingsPanel() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
          معلومات وصلاحيات النظام
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          عرض استرشادي لسياسات العزل والصلاحيات المعتمدة في المنصة (للقراءة فقط)
        </p>
      </div>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Settings aria-hidden="true" className="w-4 h-4 text-gray-500" />
            ملخص العزل والصلاحيات
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="bg-blue-50 rounded-xl p-4 border border-blue-100">
            <div className="flex items-start gap-3">
              <AlertTriangle aria-hidden="true" className="w-5 h-5 text-blue-500 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-blue-800">معلومات النظام (مرجع للقراءة فقط)</p>
                <p className="text-xs text-blue-700 mt-1 leading-5">
                  يدعم النظام تعدد المستخدمين مع فصل كامل للبيانات بحيث يرى كل مستخدم بياناته فقط،
                  بينما يملك مدير النظام صلاحية مراجعة ملفات الإنجاز وإدارة القوالب ومتابعة طلبات الترقية.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-gray-50 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-2">صلاحيات المستخدمين</h3>
              <ul className="space-y-2 text-xs text-gray-600">
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />رفع وإدارة الشواهد مع فحص الخادم</li>
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />تصدير PDF بقوالب متعددة</li>
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />مشاركة الملف برابط محمي ومحدود النطاق</li>
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />التصنيف الذكي بالذكاء الاصطناعي</li>
              </ul>
            </div>
            <div className="bg-gray-50 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-2">صلاحيات مدير النظام</h3>
              <ul className="space-y-2 text-xs text-gray-600">
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />مراجعة جميع ملفات الإنجاز</li>
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />اعتماد أو رفض الملفات مع ملاحظات</li>
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />إدارة القوالب والثيمات</li>
                <li className="flex items-center gap-2"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-teal-600" />متابعة طلبات الترقية والخدمة الهجينة</li>
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ─── المكون الرئيسي ────────────────────────────
export default function AdminDashboard() {
  const [, navigate] = useLocation();
  const { user, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>("portfolios");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileSidebarOpen) return;
    mobileCloseBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileSidebarOpen(false);
        mobileMenuBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileSidebarOpen]);

  const closeMobileSidebar = () => {
    setMobileSidebarOpen(false);
    mobileMenuBtnRef.current?.focus();
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50" dir="rtl" role="status" aria-live="polite">
        <Loader2 aria-hidden="true" className="w-8 h-8 animate-spin text-teal-600" />
        <span className="sr-only">جارٍ التحقق من الصلاحيات...</span>
      </div>
    );
  }

  if (!user || user.role !== "admin") {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-50 p-4" dir="rtl">
        <Card className="w-full max-w-md shadow-xl border-0">
          <CardContent className="p-8 text-center">
            <ShieldCheck aria-hidden="true" className="w-16 h-16 text-red-400 mx-auto mb-4" />
            <h1 className="text-xl font-bold text-gray-900 mb-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              صلاحية غير كافية
            </h1>
            <p className="text-sm text-gray-500 mb-6">هذه الصفحة متاحة لمديري النظام فقط</p>
            <Button type="button" onClick={() => navigate("/")} className="bg-teal-600 hover:bg-teal-700">
              العودة للرئيسية
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  const TABS: { id: AdminTab; label: string; icon: any; description: string }[] = [
    { id: "portfolios", label: "ملفات الإنجاز", icon: FileText, description: "مراجعة واعتماد الملفات" },
    { id: "templates", label: "القوالب", icon: Palette, description: "إدارة قوالب PDF" },
    { id: "upgrade-orders", label: "طلبات الترقية", icon: FolderOpen, description: "طلبات التصميم والخدمة الهجينة" },
    { id: "settings", label: "معلومات النظام", icon: Settings, description: "الصلاحيات والسياسات" },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex" dir="rtl">
      {/* Mobile sidebar overlay */}
      {mobileSidebarOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-black/30 z-40 lg:hidden"
          onClick={closeMobileSidebar}
        />
      )}

      {/* Sidebar */}
      <aside
        aria-label="القائمة الجانبية للوحة الإدارة"
        className={`fixed top-0 right-0 h-full bg-white border-l border-gray-200 z-50 transition-all duration-300 flex flex-col
          ${mobileSidebarOpen ? "translate-x-0" : "translate-x-full lg:translate-x-0"}
          ${sidebarCollapsed ? "w-16" : "w-64"}`}
      >
        {/* Logo */}
        <div className="p-4 border-b border-gray-100 flex items-center justify-between">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-teal-600 flex items-center justify-center">
                <ShieldCheck aria-hidden="true" className="w-5 h-5 text-white" />
              </div>
              <div>
                <p className="text-sm font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>لوحة الإدارة</p>
                <p className="text-[10px] text-gray-500">إدارة نظام سيرس</p>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label={sidebarCollapsed ? "توسيع القائمة الجانبية" : "طي القائمة الجانبية"}
            aria-expanded={!sidebarCollapsed}
            className="hidden lg:flex w-8 h-8 rounded-lg hover:bg-gray-100 items-center justify-center text-gray-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
          >
            {sidebarCollapsed ? <ChevronLeft aria-hidden="true" className="w-4 h-4" /> : <ChevronRight aria-hidden="true" className="w-4 h-4" />}
          </button>
          <button
            ref={mobileCloseBtnRef}
            type="button"
            onClick={closeMobileSidebar}
            aria-label="إغلاق قائمة لوحة الإدارة"
            className="lg:hidden min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
          >
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav aria-label="أقسام لوحة الإدارة" className="flex-1 p-2 space-y-1">
          {TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                aria-label={sidebarCollapsed ? tab.label : undefined}
                onClick={() => {
                  setActiveTab(tab.id);
                  setMobileSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600
                  ${isActive ? "bg-teal-50 text-teal-700 font-semibold" : "text-gray-600 hover:bg-gray-50"}
                  ${sidebarCollapsed ? "justify-center" : ""}`}
              >
                <Icon aria-hidden="true" className={`w-5 h-5 shrink-0 ${isActive ? "text-teal-600" : "text-gray-400"}`} />
                {!sidebarCollapsed && (
                  <div className="text-right flex-1">
                    <span className="block">{tab.label}</span>
                    <span className="block text-[10px] text-gray-500 font-normal">{tab.description}</span>
                  </div>
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer */}
        <div className="p-3 border-t border-gray-100">
          <button
            type="button"
            onClick={() => navigate("/")}
            aria-label={sidebarCollapsed ? "العودة للموقع" : undefined}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-50 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600
              ${sidebarCollapsed ? "justify-center" : ""}`}
          >
            <ArrowLeft aria-hidden="true" className="w-4 h-4" />
            {!sidebarCollapsed && <span>العودة للموقع</span>}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main
        {...(mobileSidebarOpen ? ({ inert: "" } as Record<string, unknown>) : {})}
        className={`flex-1 min-h-screen transition-all duration-300 ${sidebarCollapsed ? "lg:mr-16" : "lg:mr-64"}`}
      >
        {/* Top bar */}
        <header className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b border-gray-100">
          <div className="flex items-center justify-between px-6 py-3">
            <div className="flex items-center gap-3">
              <button
                ref={mobileMenuBtnRef}
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                aria-label="فتح قائمة لوحة الإدارة"
                aria-expanded={mobileSidebarOpen}
                className="lg:hidden min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              >
                <Menu aria-hidden="true" className="w-5 h-5" />
              </button>
              <h1 className="text-lg font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                {TABS.find(t => t.id === activeTab)?.label}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="gap-1.5">
                <ShieldCheck aria-hidden="true" className="w-3.5 h-3.5" />
                <span>{user.name || formatAdminRoleLabel(user.role)}</span>
                <span className="text-[10px] text-gray-500">({formatAdminRoleLabel(user.role)})</span>
              </Badge>
            </div>
          </div>
        </header>

        {/* Content */}
        <div className="p-6">
          {activeTab === "portfolios" && <PortfoliosPanel />}
          {activeTab === "templates" && <TemplatesPanel />}
          {activeTab === "upgrade-orders" && <UpgradeOrdersQueuePanel staffName={user.name || "مشرف الترقية"} />}
          {activeTab === "settings" && <SettingsPanel />}
        </div>
      </main>
    </div>
  );
}


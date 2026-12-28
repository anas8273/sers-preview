/*
 * شهادات الشكر والتقدير
 * هوية وزارة التعليم السعودية: ألوان مرجعية، مساحة آمنة للشعار، وتخطيط رسمي للطباعة.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Copy,
  Download,
  Hash,
  Languages,
  LayoutTemplate,
  Palette,
  Printer,
  ShieldCheck,
  ShieldOff,
  Type,
  UserCheck,
} from "lucide-react";
import { useLocation } from "wouter";
import { exportToPDF, printElement } from "@/lib/pdf-export";
import { buildPublicVerifyUrl, generateQRDataURL } from "@/lib/qr-utils";
import { MoeLogo } from "@/components/MoeLogo";
import {
  LetterheadStampPad,
  type LetterheadStampValue,
} from "@/components/LetterheadStampPad";
import { ToolPersistenceBanner } from "@/components/ToolPersistenceBanner";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { clearToolDraft, loadToolDraft, mergeUpdatedReportIdentity, saveToolDraftDurably, saveToolDraftSync, toMutableFieldDefinitions } from "@/lib/tool-draft-storage";
import { useAuth } from "@/_core/hooks/useAuth";
import { resolveAutoFillIdentity } from "@/lib/report-identity-autofill";
import { trpc } from "@/lib/trpc";
import { REPORT_TEMPLATE_DEFINITIONS } from "@shared/report-projection";
import { preflightCertificateBatch } from "@shared/m7a-diagnostics-contracts";
import {
  CERTIFICATE_STRUCTURES_6,
  getCertificateStructureById,
  type CertificateStructureId,
} from "@shared/visual-themes-registry";
import {
  formatNumeralString,
  shortenSaudiName,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  scanUnresolvedTruthSlots,
  type TruthSlotScanResult,
} from "@shared/truth-slots";
import { toast } from "sonner";

const CERTIFICATE_DRAFT_KEY = "sers:tool-draft:certificates:v1";

export type NameShortenerMode = "full" | "3" | "4";

type CertificateDraftPayload = {
  selectedThemeId: string;
  selectedTypeId: string;
  selectedStructureId?: CertificateStructureId;
  numeralMode?: NumeralMode;
  nameShortenerMode?: NameShortenerMode;
  language: "ar" | "en";
  formData: {
    recipientName: string;
    recipientTitle: string;
    reason: string;
    issuerName: string;
    issuerTitle: string;
    organization: string;
    date: string;
    certNumber: string;
    performanceCycle?: string;
    evaluationModel?: string;
    evidenceCoverage?: string;
    trainingHours?: string;
    studentNameOptional?: string;
  };
  cloudWorkId?: number | null;
  cloudRevision?: number | null;
};

const MOE_COLORS = {
  primary: "#008A76",
  primaryDark: "#006D5E",
  supporting: "#16BECF",
  graphite: "#595C61",
  mist: "#E9F6F3",
  line: "#B7DCD5",
};

/* كلا الخيارين من الهوية نفسها؛ لا تُعرض ألوان احتفالية لا تنتمي للوزارة. */
const CERT_THEMES = [
  {
    id: "moe-primary",
    name: "هوية وزارة التعليم",
    description: "أخضر الوزارة مع اللون المساند",
    bg: "#FFFFFF",
    borderColor: MOE_COLORS.primary,
    headerColor: MOE_COLORS.primaryDark,
    textColor: "#202428",
    accentColor: MOE_COLORS.graphite,
    gradientStart: MOE_COLORS.primaryDark,
    gradientMid: MOE_COLORS.primary,
    gradientEnd: MOE_COLORS.supporting,
  },
  {
    id: "moe-formal",
    name: "هوية رسمية أحادية اللون",
    description: "نسخة هادئة للطباعة الرسمية",
    bg: "#FBFDFC",
    borderColor: MOE_COLORS.primary,
    headerColor: MOE_COLORS.primaryDark,
    textColor: "#202428",
    accentColor: MOE_COLORS.graphite,
    gradientStart: MOE_COLORS.primaryDark,
    gradientMid: MOE_COLORS.primary,
    gradientEnd: MOE_COLORS.primary,
  },
];

export interface CertificateTypeOption {
  id: string;
  catalogCode: string;
  defaultStructureId: CertificateStructureId;
  title: string;
  defaultText: string;
  defaultTextEn: string;
  disclosureAr?: string;
}

const CERT_TYPES: CertificateTypeOption[] = [
  {
    id: "thanks",
    catalogCode: "SERS-CRT-02",
    defaultStructureId: "S1_ROYAL_MINISTERIAL_BORDER",
    title: "شهادة شكر وتقدير",
    defaultText: "تقديرًا لجهودكم المتميزة وعطائكم المستمر في خدمة العملية التعليمية.",
    defaultTextEn: "In recognition of your distinguished efforts and continued contribution to the educational process.",
  },
  {
    id: "excellence",
    catalogCode: "SERS-CRT-03",
    defaultStructureId: "S2_MODERN_GEOMETRIC_RIBBON",
    title: "شهادة تميز",
    defaultText: "تقديرًا لتميزكم وإبداعكم في العمل التعليمي.",
    defaultTextEn: "In recognition of your excellence and creativity in educational work.",
  },
  {
    id: "participation",
    catalogCode: "SERS-CRT-07",
    defaultStructureId: "S2_MODERN_GEOMETRIC_RIBBON",
    title: "شهادة مشاركة",
    defaultText: "نشهد بمشاركتكم الفاعلة في النشاط أو البرنامج التعليمي.",
    defaultTextEn: "This certifies your effective participation in the educational activity or programme.",
  },
  {
    id: "training",
    catalogCode: "SERS-CRT-09",
    defaultStructureId: "S5_TRAINING_HOURS_TRANSCRIPT",
    title: "شهادة حضور دورة",
    defaultText: "نشهد بحضوركم وإتمامكم للدورة التدريبية.",
    defaultTextEn: "This certifies your attendance and completion of the training course.",
    disclosureAr: "شهادة حضور وتطوير مهني مدرسي داخلي ولا تُعد اعتمادًا خارجيًا من المعهد الوطني للتطوير المهني التعليمي.",
  },
  {
    id: "student_excellence",
    catalogCode: "SERS-CRT-04",
    defaultStructureId: "S4_NAFIS_EXCELLENCE_MEDALLION",
    title: "شهادة تفوق طالب",
    defaultText: "تقديرًا لتفوقكم الدراسي وتميزكم.",
    defaultTextEn: "In recognition of your academic achievement and distinction.",
  },
  {
    id: "job_performance",
    catalogCode: "SERS-CRT-01",
    defaultStructureId: "S3_JOB_PERFORMANCE_OFFICIAL",
    title: "شهادة الأداء الوظيفي",
    defaultText: "توثيقًا لتميزكم وإنجازكم في معايير الأداء الوظيفي واستكمال الشواهد التربوية المعتمدة خلال الدورة الحالية.",
    defaultTextEn: "In official school recognition of distinguished job performance and verified educational evidence completion.",
    disclosureAr: "شهادة تقدير وتوثيق مدرسي داخلي للأداء الوظيفي ولا تُغني عن الرصد الرسمي في نظام فارس.",
  },
  {
    id: "nafis_family",
    catalogCode: "SERS-CRT-10",
    defaultStructureId: "S6_FAMILY_PARTNERSHIP_HONOR",
    title: "شهادة أسر نافس",
    defaultText: "تقديرًا لشراكتكم الأسرية الفاعلة وجهودكم المتميزة في تهيئة ودعم الأبناء لاختبارات نافس الوطنية وتعزيز نواتج التعلم.",
    defaultTextEn: "In appreciation of your distinguished family partnership in preparing students for Nafis national assessments.",
  },
];

export const CERTIFICATE_TYPES_CATALOG: readonly CertificateTypeOption[] = CERT_TYPES;

const englishTitles: Record<string, string> = {
  thanks: "Certificate of Appreciation",
  excellence: "Certificate of Excellence",
  participation: "Certificate of Participation",
  training: "Training Attendance Certificate",
  student_excellence: "Student Excellence Certificate",
  job_performance: "Job Performance Distinction Certificate",
  nafis_family: "Nafis Family Partnership Certificate",
};

/**
 * Formats a certificate recipient name respecting the 3/4-part Saudi Arabic compound-aware shortener.
 */
export function formatCertificateDisplayName(
  fullName: string,
  mode: NameShortenerMode,
): string {
  const trimmed = String(fullName ?? "").trim();
  if (!trimmed) return "";
  if (mode === "3") return shortenSaudiName(trimmed, 3);
  if (mode === "4") return shortenSaudiName(trimmed, 4);
  return trimmed;
}

/**
 * Formats numerals in certificate text according to the active `١٢٣ ⇄ 123` toggle.
 */
export function formatCertificateNumerals(
  text: string,
  numeralMode: NumeralMode,
  language: "ar" | "en" = "ar",
): string {
  if (language === "en") return text;
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

/**
 * Preflight check scanning certificate fields for unresolved `[[SLOT]]`, `{{...}}`, `[أدخل ...]`, `___+`, or `TBD` tokens.
 */
export function preflightCertificateTruthSlots(
  fields: Record<string, string | undefined>,
): TruthSlotScanResult {
  return scanUnresolvedTruthSlots(fields, { rootPath: "certificate" });
}

export default function CertificateBuilder() {
  const [, navigate] = useLocation();
  const [selectedTheme, setSelectedTheme] = useState(CERT_THEMES[0]);
  const [selectedType, setSelectedType] = useState<CertificateTypeOption>(CERT_TYPES[0]);
  const [selectedStructureId, setSelectedStructureId] = useState<CertificateStructureId>(
    "S1_ROYAL_MINISTERIAL_BORDER",
  );
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("western");
  const [nameShortenerMode, setNameShortenerMode] = useState<NameShortenerMode>("full");
  const [brandingAssets, setBrandingAssets] = useState<LetterheadStampValue | null>(null);
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const [isExporting, setIsExporting] = useState(false);
  const [cloudWorkId, setCloudWorkId] = useState<number | null>(null);
  const [cloudRevision, setCloudRevision] = useState<number | null>(null);
  const [cloudConflictMessage, setCloudConflictMessage] = useState<string | null>(null);
  const [copiedLocalConflict, setCopiedLocalConflict] = useState(false);
  const [copyLocalConflictError, setCopyLocalConflictError] = useState(false);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const hydratedRef = useRef(false);
  const [formData, setFormData] = useState({
    recipientName: "",
    recipientTitle: "",
    reason: "",
    issuerName: "",
    issuerTitle: "",
    organization: "",
    date: "",
    certNumber: "",
    performanceCycle: "1448 هـ",
    evaluationModel: "نموذج تقييم أداء المعلم (11 معيارًا)",
    evidenceCoverage: "100%",
    trainingHours: "4 ساعات",
    studentNameOptional: "",
  });

  const utils = trpc.useUtils();
  const { isAuthenticated } = useAuth();
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const didAutoFillRef = useRef(false);
  const activeOrgId = orgsQuery.data?.[0]?.id;
  const createWorkMutation = trpc.domain.work.create.useMutation();
  const createVersionMutation = trpc.domain.work.createVersion.useMutation();
  const saveReportDraftMutation = trpc.domain.reportDraft.save.useMutation();
  const createShareOutputMutation = trpc.shareOutput.create.useMutation();
  const preflightCertMutation = trpc.domain.schoolModules.certBatch.preflight.useMutation();
  const generateCertMutation = trpc.domain.schoolModules.certBatch.generate.useMutation();
  const revokeOutputMutation = trpc.domain.output.revoke.useMutation();

  // F06 / A47 / V11: Explicit separation between unissued editable draft and server-issued verifiable certificate
  const [issuedCert, setIssuedCert] = useState<{
    workItemId: number;
    workVersionId: number;
    outputId: number;
    token: string;
    verificationUrl: string;
    verifyCode12?: string;
    revoked: boolean;
  } | null>(null);
  const [postEditDroppedNotice, setPostEditDroppedNotice] = useState<string | null>(null);
  const [isIssuingCert, setIsIssuingCert] = useState(false);

  const selectedStructure = useMemo(
    () => getCertificateStructureById(selectedStructureId),
    [selectedStructureId],
  );

  const truthSlotPreflight = useMemo(
    () =>
      preflightCertificateTruthSlots({
        recipientName: formData.recipientName,
        recipientTitle: formData.recipientTitle,
        reason: formData.reason,
        issuerName: formData.issuerName,
        issuerTitle: formData.issuerTitle,
        organization: formData.organization,
        date: formData.date,
        certNumber: formData.certNumber,
        ...(selectedType.id === "job_performance"
          ? {
              performanceCycle: formData.performanceCycle,
              evaluationModel: formData.evaluationModel,
              evidenceCoverage: formData.evidenceCoverage,
            }
          : {}),
        ...(selectedType.id === "training" || selectedStructure.hasTranscriptTable
          ? { trainingHours: formData.trainingHours }
          : {}),
        ...(selectedType.id === "nafis_family"
          ? { studentNameOptional: formData.studentNameOptional }
          : {}),
      }),
    [formData, selectedType.id, selectedStructure.hasTranscriptTable],
  );

  // R74-R07: Post-edit on an issued certificate immediately drops prior signature & verification QR
  const issuedSignatureFingerprintRef = useRef<string | null>(null);
  const currentCertFingerprint = useMemo(
    () =>
      JSON.stringify({
        typeId: selectedType.id,
        structureId: selectedStructureId,
        numeralMode,
        nameShortenerMode,
        language,
        formData,
      }),
    [selectedType.id, selectedStructureId, numeralMode, nameShortenerMode, language, formData],
  );
  useEffect(() => {
    if (!issuedCert || issuedCert.revoked) {
      issuedSignatureFingerprintRef.current = null;
      return;
    }
    if (issuedSignatureFingerprintRef.current === null) {
      issuedSignatureFingerprintRef.current = currentCertFingerprint;
      return;
    }
    if (issuedSignatureFingerprintRef.current !== currentCertFingerprint) {
      setIssuedCert(null);
      issuedSignatureFingerprintRef.current = null;
      setPostEditDroppedNotice(
        "تم تعديل بيانات الشهادة بعد الإصدار — أُسقط التوقيع ورمز التحقق السابقان تلقائيًا حتى تعيد الإصدار المعتمد.",
      );
      toast.info("أُسقط التوقيع السابق تلقائيًا بعد التعديل — أعد الإصدار لاعتماد النسخة الجديدة");
    }
  }, [currentCertFingerprint, issuedCert]);

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchCsv, setBatchCsv] = useState(
    "name,title,date\nأ. سارة العتيبي,شهادة شكر وتقدير,2026-12-01\nأ. نورة الشهري,شهادة تميز,2026-12-01",
  );
  const [batchPreflight, setBatchPreflight] = useState<any>(null);
  const [batchIssued, setBatchIssued] = useState<any[]>([]);
  const liveBatchPreflight = useMemo(() => {
    try {
      return preflightCertificateBatch({ csvContent: batchCsv });
    } catch (error) {
      return {
        canIssue: false,
        valid: false,
        blocked: true,
        totalRows: 0,
        cleanCount: 0,
        blankCount: 0,
        blankRows: 0,
        missingTitleCount: 0,
        duplicateCount: 0,
        duplicateRows: 0,
        formulaInjectionCount: 0,
        detectedColumns: {
          hasHeader: false,
          headers: [],
          nameColumn: null,
          titleColumn: null,
          dateColumn: null,
          roleColumn: null,
        },
        errors: [{ rowNumber: 1, reason: error instanceof Error ? error.message : "تعذر قراءة CSV" }],
        cleanRows: [],
      };
    }
  }, [batchCsv]);

  const activeBatchPreflight = batchPreflight ?? liveBatchPreflight;

  const handleDownloadCertDocx = (cert: { recipientName: string; docxBase64?: string }) => {
    if (!cert.docxBase64) return;
    const bytes = Uint8Array.from(atob(cert.docxBase64), c => c.charCodeAt(0));
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `شهادة_${cert.recipientName.replace(/\s+/g, "_")}.docx`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleBatchPreflight = async () => {
    if (!activeOrgId) {
      setBatchPreflight(liveBatchPreflight);
      if (liveBatchPreflight.canIssue) {
        toast.success(`فحص محلي ناجح: ${liveBatchPreflight.cleanCount} شهادة جاهزة (يلزم عضوية مدرسة للإصدار السحابي)`);
      } else {
        toast.error(`يوجد ${liveBatchPreflight.errors.length} ملاحظات في الكشف تمنع الإصدار`);
      }
      return;
    }
    try {
      const res = await preflightCertMutation.mutateAsync({
        organizationId: activeOrgId,
        csvContent: batchCsv,
      });
      setBatchPreflight(res);
      if (res.canIssue) {
        toast.success(`جاهز للإصدار: ${res.cleanCount} شهادة`);
      } else {
        toast.error(`يوجد ${res.errors.length} ملاحظات في الكشف تمنع الإصدار`);
      }
    } catch (e: any) {
      toast.error(e?.message || "تعذر فحص كشف الشهادات");
    }
  };

  const handleBatchGenerate = async () => {
    if (!liveBatchPreflight.canIssue) {
      toast.error(liveBatchPreflight.errors[0]?.reason || "توجد أخطاء في الكشف تمنع إصدار الدفعة");
      return;
    }
    if (!activeOrgId) {
      toast.error("تحتاج إلى عضوية مدرسة لإصدار الشهادات الجماعية");
      return;
    }
    try {
      const res = await generateCertMutation.mutateAsync({
        organizationId: activeOrgId,
        title: selectedType.title,
        csvContent: batchCsv,
      });
      setBatchIssued(res.certificates);
      toast.success(`تم إصدار ${res.certificates.length} شهادة بملفات DOCX مع رمز QR مستقل`);
    } catch (e: any) {
      toast.error(e?.message || "تعذر إصدار الشهادات الجماعية");
    }
  };

  const handleRevokeSingleCert = async (outputId: number) => {
    try {
      await revokeOutputMutation.mutateAsync({ id: outputId });
      setBatchIssued(prev =>
        prev.map(c => (c.outputId === outputId ? { ...c, revoked: true } : c)),
      );
      toast.success("تم إبطال رمز التحقق لهذه الشهادة فقط");
    } catch (e: any) {
      toast.error(e?.message || "تعذر إبطال الشهادة");
    }
  };

  const currentDraftPayload = useMemo<CertificateDraftPayload>(() => ({
    selectedThemeId: selectedTheme.id,
    selectedTypeId: selectedType.id,
    selectedStructureId,
    numeralMode,
    nameShortenerMode,
    language,
    formData,
    cloudWorkId,
    cloudRevision,
  }), [
    selectedTheme.id,
    selectedType.id,
    selectedStructureId,
    numeralMode,
    nameShortenerMode,
    language,
    formData,
    cloudWorkId,
    cloudRevision,
  ]);

  useEffect(() => {
    const stored = loadToolDraft<CertificateDraftPayload>(CERTIFICATE_DRAFT_KEY);
    if (stored?.draft) {
      const theme = CERT_THEMES.find(item => item.id === stored.draft.selectedThemeId);
      const type = CERT_TYPES.find(item => item.id === stored.draft.selectedTypeId);
      if (theme) setSelectedTheme(theme);
      if (type) setSelectedType(type);
      if (stored.draft.selectedStructureId) {
        setSelectedStructureId(getCertificateStructureById(stored.draft.selectedStructureId).id);
      }
      if (stored.draft.numeralMode === "arabic_indic" || stored.draft.numeralMode === "western") {
        setNumeralMode(stored.draft.numeralMode);
      }
      if (
        stored.draft.nameShortenerMode === "full" ||
        stored.draft.nameShortenerMode === "3" ||
        stored.draft.nameShortenerMode === "4"
      ) {
        setNameShortenerMode(stored.draft.nameShortenerMode);
      }
      if (stored.draft.language === "ar" || stored.draft.language === "en") {
        setLanguage(stored.draft.language);
      }
      if (stored.draft.formData) {
        setFormData(prev => ({ ...prev, ...stored.draft.formData }));
      }
      if (typeof stored.draft.cloudWorkId === "number") {
        setCloudWorkId(stored.draft.cloudWorkId);
      }
      if (typeof stored.draft.cloudRevision === "number") {
        setCloudRevision(stored.draft.cloudRevision);
      }
      setLastSavedAt(stored.updatedAt);
    }
    hydratedRef.current = true;
  }, []);

  useEffect(() => {
    if (!hydratedRef.current || didAutoFillRef.current) return;
    if (isAuthenticated && orgsQuery.isLoading) return;
    didAutoFillRef.current = true;
    const primaryOrg = Array.isArray(orgsQuery.data) ? orgsQuery.data[0] : undefined;
    const patch = resolveAutoFillIdentity({
      org: primaryOrg ?? null,
      current: {
        schoolName: formData.organization,
        reportPreparer: formData.issuerName,
      },
    });
    if (!patch.schoolName && !patch.reportPreparer) return;
    setFormData(prev => ({
      ...prev,
      ...(prev.organization.trim() ? {} : patch.schoolName ? { organization: patch.schoolName } : {}),
      ...(prev.issuerName.trim() ? {} : patch.reportPreparer ? { issuerName: patch.reportPreparer } : {}),
    }));
  }, [isAuthenticated, orgsQuery.data, orgsQuery.isLoading, formData.organization, formData.issuerName]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const saved = saveToolDraftSync(CERTIFICATE_DRAFT_KEY, currentDraftPayload);
    if (saved) setLastSavedAt(saved.updatedAt);
  }, [currentDraftPayload]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (!hydratedRef.current) return;
      void saveToolDraftDurably(CERTIFICATE_DRAFT_KEY, currentDraftPayload);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [currentDraftPayload]);

  const handleSaveLocal = async () => {
    const saved = await saveToolDraftDurably(CERTIFICATE_DRAFT_KEY, currentDraftPayload);
    if (saved) {
      setLastSavedAt(saved.updatedAt);
      toast.success("تم حفظ مسودة الشهادة محليًا (مشفر)");
    } else {
      toast.error("تعذر الحفظ المحلي الآن");
    }
  };

  const handleSaveCloud = async () => {
    setIsSavingCloud(true);
    setCloudConflictMessage(null);
    try {
      const customTemplate = REPORT_TEMPLATE_DEFINITIONS.custom;
      const workTitle = `${selectedType.title}${formData.recipientName.trim() ? ` — ${formData.recipientName.trim()}` : ""}`.slice(0, 255);
      let targetWorkId = cloudWorkId;
      if (!targetWorkId) {
        const created = await createWorkMutation.mutateAsync({
          title: workTitle,
          type: "report",
          ownerType: "personal",
        });
        targetWorkId = created?.id ?? null;
      }
      if (!targetWorkId) {
        toast.error("تعذر إنشاء سجل الشهادة في أعمالي");
        return;
      }
      const summaryLines = [
        `نوع الشهادة: ${selectedType.title} (${selectedType.catalogCode})`,
        `هيكل التصميم: ${selectedStructure.code} — ${selectedStructure.nameAr}`,
        `اللغة: ${language === "ar" ? "العربية" : "الإنجليزية"}`,
        formData.recipientName ? `المستلم: ${formatCertificateDisplayName(formData.recipientName, nameShortenerMode)}` : "",
        formData.recipientTitle ? `الصفة: ${formData.recipientTitle}` : "",
        formData.reason ? `النص: ${formData.reason}` : "",
        formData.date ? `التاريخ: ${formData.date}` : "",
        formData.certNumber ? `الرقم: ${formData.certNumber}` : "",
      ].filter(Boolean).join("\n");
      const existingDraft = cloudWorkId
        ? await utils.domain.reportDraft.get.fetch({ workItemId: targetWorkId }).catch(() => null)
        : null;
      const activeTemplateId = existingDraft?.draft.templateId ?? "custom";
      const activeTemplateVersionId = existingDraft?.draft.templateVersionId ?? `${customTemplate.id}@${customTemplate.version}`;
      const activeFieldDefs = toMutableFieldDefinitions(
        existingDraft?.draft.fieldDefinitions?.length
          ? existingDraft.draft.fieldDefinitions
          : customTemplate.fields,
      );
      const savePayload = {
        workItemId: targetWorkId,
        expectedRevision: existingDraft?.draft.revision ?? 0,
        schemaVersion: 2 as const,
        templateId: activeTemplateId,
        templateVersionId: activeTemplateVersionId,
        themeId: existingDraft?.draft.themeId ?? "formal",
        fontFamily: existingDraft?.draft.fontFamily ?? "Cairo",
        fieldDefinitions: activeFieldDefs,
        fields: { ...(existingDraft?.draft.fields ?? {}), summary: summaryLines },
        reportIdentity: mergeUpdatedReportIdentity(existingDraft?.draft.reportIdentity, {
          schoolName: formData.organization,
          reportPreparer: formData.issuerName,
        }),
        evidenceAssetIds: existingDraft?.draft.evidenceAssetIds ?? [],
      };
      if (cloudRevision !== null) {
        savePayload.expectedRevision = cloudRevision;
      }
      const savedCloud = await saveReportDraftMutation.mutateAsync(savePayload);
      const nextRevision = typeof savedCloud?.revision === "number" ? savedCloud.revision : savePayload.expectedRevision + 1;
      setCloudWorkId(targetWorkId);
      setCloudRevision(nextRevision);
      setCloudConflictMessage(null);
      const nextPayload = { ...currentDraftPayload, cloudWorkId: targetWorkId, cloudRevision: nextRevision };
      const saved = await saveToolDraftDurably(CERTIFICATE_DRAFT_KEY, nextPayload);
      if (saved) setLastSavedAt(saved.updatedAt);
      toast.success(`تم حفظ الشهادة في أعمالي (#${targetWorkId})`);
    } catch (error) {
      if (isTrpcConflictError(error)) {
        setCloudConflictMessage(
          extractConflictMessage(
            error,
            "تختلف مراجعة الخادم عن مسودتك المحلية في أعمالي السحابية. انسخ تعديلاتك المحلية أو حدّث مراجعة الخادم قبل إعادة الحفظ.",
          ),
        );
        toast.error("تعارض في المراجعة (409) — تم الاحتفاظ بتعديلاتك المحلية");
      } else {
        toast.error("تعذر الحفظ في أعمالي السحابية");
      }
    } finally {
      setIsSavingCloud(false);
    }
  };

  const handleCopyLocalConflict = async () => {
    setCopyLocalConflictError(false);
    const payload = [
      `نوع الشهادة: ${selectedType.title}`,
      formData.recipientName ? `المستلم: ${formData.recipientName}` : "",
      formData.recipientTitle ? `الصفة: ${formData.recipientTitle}` : "",
      formData.reason ? `النص: ${formData.reason}` : "",
      formData.organization ? `المدرسة: ${formData.organization}` : "",
      formData.issuerName ? `المُصدر: ${formData.issuerName}` : "",
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(payload || JSON.stringify(currentDraftPayload, null, 2));
      setCopiedLocalConflict(true);
      window.setTimeout(() => setCopiedLocalConflict(false), 2500);
    } catch {
      setCopyLocalConflictError(true);
    }
  };

  const handleReloadServerRevision = async () => {
    if (!cloudWorkId) return;
    setIsReloadingConflict(true);
    try {
      const fresh = await utils.domain.reportDraft.get.fetch({ workItemId: cloudWorkId });
      const freshRev = fresh?.draft?.revision;
      if (typeof freshRev === "number") {
        setCloudRevision(freshRev);
        const saved = await saveToolDraftDurably(CERTIFICATE_DRAFT_KEY, {
          ...currentDraftPayload,
          cloudRevision: freshRev,
        });
        if (saved) setLastSavedAt(saved.updatedAt);
      }
      setCloudConflictMessage(null);
      toast.success("تم تحديث مراجعة الخادم مع الاحتفاظ بتعديلاتك المحلية — يمكنك إعادة الحفظ الآن.");
    } catch {
      toast.error("تعذر تحديث المراجعة من الخادم");
    } finally {
      setIsReloadingConflict(false);
    }
  };

  const handleResetDraft = () => {
    clearToolDraft(CERTIFICATE_DRAFT_KEY);
    setSelectedTheme(CERT_THEMES[0]);
    setSelectedType(CERT_TYPES[0]);
    setSelectedStructureId("S1_ROYAL_MINISTERIAL_BORDER");
    setNumeralMode("western");
    setNameShortenerMode("full");
    setLanguage("ar");
    setCloudWorkId(null);
    setCloudRevision(null);
    setCloudConflictMessage(null);
    setIssuedCert(null);
    setLastSavedAt(null);
    setFormData({
      recipientName: "",
      recipientTitle: "",
      reason: "",
      issuerName: "",
      issuerTitle: "",
      organization: "",
      date: "",
      certNumber: "",
      performanceCycle: "1448 هـ",
      evaluationModel: "نموذج تقييم أداء المعلم (11 معيارًا)",
      evidenceCoverage: "100%",
      trainingHours: "4 ساعات",
      studentNameOptional: "",
    });
    toast.info("تم مسح مسودة الشهادة");
  };

  // A47 / V11: Issue a standalone verifiable certificate via immutable WorkVersion + server QR token
  const handleIssueVerifiedCertificate = async () => {
    if (!truthSlotPreflight.valid) {
      toast.error(
        `يوجد ${truthSlotPreflight.requiredCount} خانة غير مكتملة (${truthSlotPreflight.unresolvedSlots[0]?.token ?? "[[SLOT]]"}) يجب استبدالها قبل الإصدار الرسمي`,
      );
      return;
    }
    if (!isAuthenticated) {
      toast.info("يلزم تسجيل الدخول لإصدار شهادة معتمدة برمز تحقق خادمي");
      navigate(`/login?returnTo=${encodeURIComponent("/certificates")}`);
      return;
    }
    if (!formData.recipientName.trim()) {
      toast.error("أدخل اسم المستلم قبل إصدار الشهادة الرسمية");
      return;
    }
    setIsIssuingCert(true);
    try {
      const displayRecipient = formatCertificateDisplayName(
        formData.recipientName.trim(),
        nameShortenerMode,
      );
      const workTitle = `${selectedType.title} — ${displayRecipient}`.slice(0, 255);
      let targetWorkId = cloudWorkId;
      if (!targetWorkId) {
        const created = await createWorkMutation.mutateAsync({
          title: workTitle,
          type: "report",
          ownerType: "personal",
        });
        targetWorkId = created?.id ?? null;
      }
      if (!targetWorkId) throw new Error("تعذر إنشاء سجل الشهادة");

      const summaryLines = [
        `الرمز المرجعي: ${selectedType.catalogCode} (${selectedStructure.code})`,
        `المستلم: ${displayRecipient}`,
        formData.recipientTitle.trim() ? `الصفة: ${formData.recipientTitle.trim()}` : "",
        formData.reason.trim() || selectedType.defaultText,
        formData.date.trim() ? `التاريخ: ${formData.date.trim()}` : "",
        formData.certNumber.trim() ? `الرقم: ${formData.certNumber.trim()}` : "",
      ].filter(Boolean).join("\n");

      const version = await createVersionMutation.mutateAsync({
        id: targetWorkId,
        reason: `إصدار ${selectedType.title} معتمدة (${selectedType.catalogCode})`,
        snapshot: {
          kind: "report",
          work: { id: targetWorkId, title: workTitle },
          capturedAt: new Date().toISOString(),
          reportDraft: {
            schemaVersion: 2,
            templateId: "custom",
            templateVersionId: "custom@1",
            themeId: "formal",
            fontFamily: "Cairo",
            documentRole: "certificate",
            certificateStatus: "issued",
            fields: { summary: summaryLines },
            reportIdentity: {
              version: "1",
              ...(formData.organization.trim() ? { schoolName: formData.organization.trim() } : {}),
              ...(formData.issuerName.trim() ? { reportPreparer: formData.issuerName.trim() } : {}),
            },
          },
        },
      });
      const workVersionId = (version as { id?: number })?.id;
      if (!workVersionId) throw new Error("تعذر تثبيت نسخة الشهادة");

      const output = await createShareOutputMutation.mutateAsync({
        workVersionId,
        type: "qr",
        visibility: "public",
      });
      if (!output?.token || !output?.id) throw new Error("تعذر إنشاء رمز التحقق المعتمد");

      const origin =
        typeof window !== "undefined" && /^https:\/\/(?!localhost|127\.0\.0\.1)/i.test(window.location.origin)
          ? window.location.origin
          : "https://sers.edu.sa";
      const outputCode12 = (output as { verificationCode12?: string })?.verificationCode12;
      const verificationUrl = outputCode12
        ? buildPublicVerifyUrl(outputCode12, origin)
        : `${origin}/output/${output.token}`;
      setCloudWorkId(targetWorkId);
      setPostEditDroppedNotice(null);
      issuedSignatureFingerprintRef.current = currentCertFingerprint;
      setIssuedCert({
        workItemId: targetWorkId,
        workVersionId,
        outputId: output.id,
        token: output.token,
        verificationUrl,
        verifyCode12: outputCode12,
        revoked: false,
      });
      toast.success("تم إصدار الشهادة الرسمية برمز تحقق خادمي مستقل");
    } catch (err: any) {
      toast.error(err?.message || "تعذر إصدار الشهادة المعتمدة حاليًا");
    } finally {
      setIsIssuingCert(false);
    }
  };

  const handleRevokeIssuedCertificate = async () => {
    if (!issuedCert || issuedCert.revoked) return;
    try {
      await revokeOutputMutation.mutateAsync({ id: issuedCert.outputId });
      setIssuedCert(prev => (prev ? { ...prev, revoked: true } : null));
      toast.success("تم إبطال رمز التحقق لهذه الشهادة — لن يعود الرابط صالحًا بعد الآن");
    } catch (err: any) {
      toast.error(err?.message || "تعذر إبطال رمز التحقق لهذه الشهادة");
    }
  };

  // A47 / V11: Editable copy NEVER inherits issued/revoked QR or output token!
  const handleCreateEditableCopy = () => {
    setIssuedCert(null);
    setCloudWorkId(null);
    setCloudRevision(null);
    setCloudConflictMessage(null);
    toast.info("تم إنشاء مسودة قابلة للتحرير دون وراثة رمز التحقق أو حالة الإصدار السابقة.");
  };

  // F06 / A47: Strictly ZERO fake offline QR on unissued drafts or revoked certificates!
  const activeVerifiedQrUrl = issuedCert && !issuedCert.revoked ? issuedCert.verificationUrl : null;
  const qrData = useMemo(
    () => (activeVerifiedQrUrl ? generateQRDataURL(activeVerifiedQrUrl) : ""),
    [activeVerifiedQrUrl],
  );

  const certificateCopy =
    language === "en"
      ? {
          intro:
            selectedType.id === "thanks" || selectedType.id === "nafis_family"
              ? "The school administration proudly extends its appreciation to"
              : "The school administration hereby certifies that",
          recipient: "Recipient Name",
          position: "Position",
          date: "Date",
          footer: "Ministry of Education | Kingdom of Saudi Arabia",
        }
      : {
          intro:
            selectedType.id === "thanks" || selectedType.id === "nafis_family"
              ? "يسر إدارة المدرسة أن تتقدم بخالص الشكر والتقدير إلى"
              : selectedType.id === "job_performance"
                ? "تشهد إدارة المدرسة وتوثّق تميّز الأداء الوظيفي لكلٍ من"
                : "تشهد إدارة المدرسة بأن",
          recipient: "اسم المستلم",
          position: "صفة المستلم",
          date: "التاريخ",
          footer: "وزارة التعليم | المملكة العربية السعودية",
        };

  const certificateTitle = language === "en" ? englishTitles[selectedType.id] : selectedType.title;
  const rawCertificateReason =
    formData.reason || (language === "en" ? selectedType.defaultTextEn : selectedType.defaultText);
  const certificateReason = formatCertificateNumerals(rawCertificateReason, numeralMode, language);
  const displayRecipientName = formatCertificateDisplayName(
    formData.recipientName,
    nameShortenerMode,
  );
  const displayOrganization = formatCertificateNumerals(
    formData.organization || brandingAssets?.letterhead.schoolName || "",
    numeralMode,
    language,
  );
  const displayDate = formData.date
    ? formatCertificateNumerals(formData.date, numeralMode, language)
    : "____/____/____";
  const displayCertNumber = formData.certNumber
    ? formatCertificateNumerals(formData.certNumber, numeralMode, language)
    : "";

  const handleExportPDF = async () => {
    if (!truthSlotPreflight.valid) {
      toast.error(
        `لا يمكن التصدير قبل استبدال ${truthSlotPreflight.requiredCount} خانة غير مكتملة (${truthSlotPreflight.unresolvedSlots[0]?.token ?? "[[SLOT]]"})`,
      );
      return;
    }
    setIsExporting(true);
    try {
      await exportToPDF("cert-preview", `${selectedType.title}_${displayRecipientName || "شهادة"}.pdf`, undefined, {
        landscape: selectedStructure.orientation !== "portrait",
        numeralMode,
      });
    } finally {
      setIsExporting(false);
    }
  };

  const updateLanguage = (nextLanguage: "ar" | "en") => {
    if (nextLanguage === language) return;
    setLanguage(nextLanguage);
    const previousDefault = language === "ar" ? selectedType.defaultText : selectedType.defaultTextEn;
    if (!formData.reason || formData.reason === previousDefault) {
      setFormData((previous) => ({
        ...previous,
        reason: nextLanguage === "ar" ? selectedType.defaultText : selectedType.defaultTextEn,
      }));
    }
  };

  const t = selectedTheme;
  const footerGradId = `certFooterGrad-${t.id}`;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F5F8F7] pb-20 lg:pb-0" dir="rtl">
      <div className="flex min-h-screen flex-col lg:flex-row">
        <aside className="lg:sticky lg:top-0 lg:h-screen lg:w-[380px] lg:shrink-0 lg:overflow-y-auto border-l border-[#DCE8E5] bg-white p-5 sm:p-6">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="mb-6 flex items-center gap-2 text-sm text-[#595C61] transition-colors hover:text-[#006D5E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>العودة للرئيسية</span>
          </button>

          <div className="mb-6 border-b border-[#E4EFEC] pb-5">
            <p className="mb-2 text-xs font-bold tracking-wide text-[#008A76]">وزارة التعليم · المملكة العربية السعودية</p>
            <h1 className="mb-1 text-xl font-black text-[#1E2C2A]" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              شهادات الشكر والتقدير
            </h1>
            <p className="text-xs leading-5 text-[#66736F]">نموذج رسمي قابل للطباعة والتصدير وفق هوية وزارة التعليم.</p>
          </div>

          <div className="mb-5">
            <ToolPersistenceBanner
              lastSavedAt={lastSavedAt}
              cloudWorkId={cloudWorkId}
              isSavingCloud={isSavingCloud}
              onSaveLocal={() => void handleSaveLocal()}
              onSaveCloud={() => void handleSaveCloud()}
              onResetDraft={handleResetDraft}
              cloudConflict={cloudConflictMessage ? {
                message: cloudConflictMessage,
                copiedLocal: copiedLocalConflict,
                copyError: copyLocalConflictError,
                isReloading: isReloadingConflict,
                onCopyLocal: () => void handleCopyLocalConflict(),
                onReloadServerRevision: () => void handleReloadServerRevision(),
              } : null}
              compact
            />
          </div>

          {/* F06 / A47 / V11: Explicit Certificate Authority Controls (Draft vs Issued vs Revoked vs Editable Copy) */}
          <div className="mb-5 rounded-xl border border-[#DCE8E5] bg-[#F5F8F7] p-3 space-y-2.5" data-testid="certificate-authority-panel">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#006D5E]">حالة الإصدار والتحقق</span>
              <span
                data-testid="certificate-authority-status"
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  issuedCert && !issuedCert.revoked
                    ? "bg-emerald-100 text-emerald-800"
                    : issuedCert?.revoked
                      ? "bg-rose-100 text-rose-800"
                      : "bg-amber-100 text-amber-900"
                }`}
              >
                {issuedCert && !issuedCert.revoked
                  ? "شهادة مُصدرة برمز تحقق"
                  : issuedCert?.revoked
                    ? "تم إبطال الشهادة"
                    : "مسودة قابلة للتحرير (بلا QR)"}
              </span>
            </div>
            {postEditDroppedNotice && (
              <p
                role="alert"
                data-testid="cert-post-edit-dropped-banner"
                className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-950"
              >
                {postEditDroppedNotice}
              </p>
            )}
            {issuedCert && !issuedCert.revoked ? (
              <div className="space-y-2">
                <a
                  href={issuedCert.verificationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  className="block truncate rounded border border-emerald-200 bg-white px-2 py-1 font-mono text-[10px] text-teal-800 underline"
                >
                  {issuedCert.verificationUrl}
                </a>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleRevokeIssuedCertificate()}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    إبطال هذه الشهادة
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateEditableCopy}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#DCE8E5] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#1E2C2A] hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    نسخة للتحرير بلا QR
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isIssuingCert}
                  onClick={() => void handleIssueVerifiedCertificate()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#006D5E] px-3 py-2 text-xs font-bold text-white hover:bg-[#00594D] disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {isIssuingCert ? "جاري الإصدار المعتمد..." : "إصدار شهادة رسمية برمز تحقق QR"}
                </button>
                {issuedCert?.revoked && (
                  <button
                    type="button"
                    onClick={handleCreateEditableCopy}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DCE8E5] bg-white px-3 py-1.5 text-[11px] font-bold text-[#1E2C2A] hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    إنشاء نسخة قابلة للتحرير (بدون وراثة QR المُبطل)
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="mb-5 rounded-xl border border-[#DCE8E5] bg-[#F5F8F7] p-3">
            <button
              type="button"
              onClick={() => setBatchOpen(v => !v)}
              className="flex w-full items-center justify-between text-xs font-bold text-[#006D5E]"
            >
              <span>التوليد الجماعي للشهادات من CSV/Excel</span>
              <span>{batchOpen ? "إخفاء" : "فتح"}</span>
            </button>
            {batchOpen && (
              <div className="mt-3 space-y-2">
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] leading-relaxed text-amber-950">
                  تنبيه النطاق: شهادات التقدير الصادرة من المدرسة لا تُثبت حضورًا تدريبيًا بمفردها دون سجل حضور معتمد. يجب أن يتضمن الكشف عمود الاسم وعمود عنوان الشهادة بشكل صريح.
                </p>
                <textarea
                  rows={4}
                  value={batchCsv}
                  onChange={e => {
                    setBatchCsv(e.target.value);
                    setBatchPreflight(null);
                  }}
                  dir="ltr"
                  aria-label="بيانات دفعة الشهادات بصيغة CSV"
                  className="w-full rounded-lg border border-[#DCE8E5] bg-white p-2 font-mono text-[11px]"
                />
                {activeBatchPreflight?.detectedColumns && (
                  <div className="rounded-lg border border-[#DCE8E5] bg-white px-2.5 py-2 text-[10px] text-[#34403D]">
                    <div className="font-bold text-[#006D5E] mb-1">معاينة خريطة الأعمدة:</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      <span>الاسم: {activeBatchPreflight.detectedColumns.nameColumn !== null ? `عمود ${activeBatchPreflight.detectedColumns.nameColumn + 1}` : "مفقود"}</span>
                      <span>العنوان: {activeBatchPreflight.detectedColumns.titleColumn !== null ? `عمود ${activeBatchPreflight.detectedColumns.titleColumn + 1}` : "مفقود"}</span>
                      <span>التاريخ: {activeBatchPreflight.detectedColumns.dateColumn !== null ? `عمود ${activeBatchPreflight.detectedColumns.dateColumn + 1}` : "افتراضي اليوم"}</span>
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleBatchPreflight()}
                    className="rounded-lg border border-[#008A76] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#006D5E]"
                  >
                    فحص الكشف (Preflight)
                  </button>
                  <button
                    type="button"
                    disabled={!liveBatchPreflight.canIssue || generateCertMutation.isPending}
                    onClick={() => void handleBatchGenerate()}
                    className="rounded-lg bg-[#006D5E] px-2.5 py-1.5 text-[11px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    إصدار الدفعة مع QR
                  </button>
                </div>
                {activeBatchPreflight && (
                  <div
                    className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                      activeBatchPreflight.canIssue
                        ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                        : "border-rose-200 bg-rose-50 text-rose-950"
                    }`}
                  >
                    <p className="font-bold">
                      صالحة: {activeBatchPreflight.cleanCount} · فارغة: {activeBatchPreflight.blankCount} · عناوين ناقصة: {activeBatchPreflight.missingTitleCount ?? 0} · مكررة: {activeBatchPreflight.duplicateCount}
                    </p>
                    {Array.isArray(activeBatchPreflight.errors) && activeBatchPreflight.errors.length > 0 && (
                      <ul className="mt-1 list-disc pr-4 space-y-0.5 text-[10px]">
                        {activeBatchPreflight.errors.slice(0, 6).map((err: { rowNumber: number; reason: string }, i: number) => (
                          <li key={`${err.rowNumber}-${i}`}>
                            صف {err.rowNumber}: {err.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {batchIssued.map(cert => (
                  <div
                    key={cert.outputId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE8E5] bg-white px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate font-bold">{cert.recipientName}</span>
                    <div className="flex items-center gap-2">
                      {cert.outputToken && !cert.revoked && (
                        <a
                          href={`/output/${cert.outputToken}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#006D5E] underline"
                        >
                          تحقق فردي
                        </a>
                      )}
                      {cert.docxBase64 && (
                        <button
                          type="button"
                          onClick={() => handleDownloadCertDocx(cert)}
                          className="text-[#008A76] underline"
                        >
                          DOCX
                        </button>
                      )}
                      {cert.revoked ? (
                        <span className="text-rose-700 font-bold">ملغاة</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRevokeSingleCert(cert.outputId)}
                          className="text-rose-700 underline"
                        >
                          إبطال QR
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!truthSlotPreflight.valid && (
            <div
              role="alert"
              data-testid="certificate-truth-slot-warning"
              className="mb-5 rounded-xl border-2 border-rose-300 bg-rose-50 p-3 text-xs text-rose-950 space-y-1.5"
            >
              <div className="flex items-center gap-1.5 font-extrabold text-rose-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
                <span>
                  تنبيه قبل التصدير: توجد {truthSlotPreflight.requiredCount} خانة غير مكتملة ([[SLOT]])
                </span>
              </div>
              <p className="text-[11px] leading-5 text-rose-900/90">
                استبدل جميع الخانات المؤقتة ببيانات فعلية قبل الإصدار الرسمي أو تحميل PDF:
              </p>
              <ul className="list-disc pr-4 space-y-0.5 font-mono text-[10px]">
                {truthSlotPreflight.unresolvedSlots.slice(0, 5).map((slot, idx) => (
                  <li key={`${slot.path}-${idx}`}>
                    {slot.token} ({slot.path})
                  </li>
                ))}
              </ul>
            </div>
          )}

          <section className="mb-6" aria-labelledby="certificate-type-heading">
            <h2 id="certificate-type-heading" className="mb-2 flex items-center gap-1 text-sm font-bold text-[#34403D]">
              <Type className="h-4 w-4 text-[#008A76]" aria-hidden="true" /> نوع الشهادة
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {CERT_TYPES.map((type) => (
                <button
                  type="button"
                  key={type.id}
                  data-cert-code={type.catalogCode}
                  onClick={() => {
                    setSelectedType(type);
                    setSelectedStructureId(type.defaultStructureId);
                    setFormData((previous) => ({
                      ...previous,
                      reason: language === "ar" ? type.defaultText : type.defaultTextEn,
                    }));
                  }}
                  aria-pressed={selectedType.id === type.id}
                  className="rounded-lg border px-3 py-2 text-right text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-1"
                  style={
                    selectedType.id === type.id
                      ? { borderColor: MOE_COLORS.primary, backgroundColor: MOE_COLORS.mist, color: MOE_COLORS.primaryDark }
                      : { borderColor: "#DCE8E5", color: "#52605C" }
                  }
                >
                  <span className="block font-bold">{type.title}</span>
                  <span className="mt-0.5 block font-mono text-[9px] opacity-75">{type.catalogCode}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="mb-6" aria-labelledby="certificate-structure-heading">
            <h2 id="certificate-structure-heading" className="mb-2 flex items-center gap-1 text-sm font-bold text-[#34403D]">
              <LayoutTemplate className="h-4 w-4 text-[#008A76]" aria-hidden="true" /> هيكل تصميم الشهادة (S1–S6)
            </h2>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="اختيار هيكل تصميم الشهادة">
              {CERTIFICATE_STRUCTURES_6.map((structure) => {
                const active = selectedStructureId === structure.id;
                return (
                  <button
                    key={structure.id}
                    type="button"
                    data-structure-code={structure.code}
                    aria-pressed={active}
                    onClick={() => setSelectedStructureId(structure.id)}
                    className={`rounded-lg border px-2.5 py-2 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] ${
                      active
                        ? "border-[#008A76] bg-[#E9F6F3] text-[#006D5E]"
                        : "border-[#DCE8E5] bg-white text-[#52605C] hover:bg-[#F5F8F7]"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-1 text-[10px] font-black">
                      <span>{structure.code}</span>
                      <span className="opacity-70">{structure.orientation === "portrait" ? "طولي" : "عرضي"}</span>
                    </span>
                    <span className="mt-0.5 block text-[11px] font-bold leading-snug">{structure.nameAr}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="mb-6" aria-labelledby="certificate-theme-heading">
            <h2 id="certificate-theme-heading" className="mb-2 flex items-center gap-1 text-sm font-bold text-[#34403D]">
              <Palette className="h-4 w-4 text-[#008A76]" aria-hidden="true" /> مظهر الهوية
            </h2>
            <div className="space-y-2">
              {CERT_THEMES.map((theme) => (
                <button
                  type="button"
                  key={theme.id}
                  onClick={() => setSelectedTheme(theme)}
                  aria-pressed={selectedTheme.id === theme.id}
                  className="flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-1"
                  style={
                    selectedTheme.id === theme.id
                      ? { borderColor: MOE_COLORS.primary, backgroundColor: MOE_COLORS.mist }
                      : { borderColor: "#DCE8E5" }
                  }
                >
                  <span className="h-5 w-5 shrink-0 rounded-full border border-white shadow-sm" style={{ background: `linear-gradient(135deg, ${theme.gradientStart}, ${theme.gradientEnd})` }} />
                  <span>
                    <span className="block text-xs font-bold text-[#34403D]">{theme.name}</span>
                    <span className="block pt-0.5 text-[10px] text-[#73807C]">{theme.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="mb-6 grid grid-cols-1 gap-4" aria-labelledby="certificate-language-heading">
            <div>
              <h2 id="certificate-language-heading" className="mb-2 flex items-center gap-1 text-sm font-bold text-[#34403D]">
                <Languages className="h-4 w-4 text-[#008A76]" aria-hidden="true" /> لغة الشهادة
              </h2>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => updateLanguage("ar")} aria-pressed={language === "ar"} className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-1 ${language === "ar" ? "border-[#008A76] bg-[#E9F6F3] text-[#006D5E]" : "border-[#DCE8E5] text-[#52605C]"}`}>العربية</button>
                <button type="button" onClick={() => updateLanguage("en")} aria-pressed={language === "en"} className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-1 ${language === "en" ? "border-[#008A76] bg-[#E9F6F3] text-[#006D5E]" : "border-[#DCE8E5] text-[#52605C]"}`}>English</button>
              </div>
            </div>

            <div>
              <h2 className="mb-2 flex items-center gap-1 text-sm font-bold text-[#34403D]">
                <Hash className="h-4 w-4 text-[#008A76]" aria-hidden="true" /> نمط الأرقام (١٢٣ ⇄ 123)
              </h2>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="التبديل بين الأرقام العربية الهندية والغربية">
                <button
                  type="button"
                  data-testid="cert-numeral-western"
                  aria-pressed={numeralMode === "western"}
                  onClick={() => setNumeralMode("western")}
                  className={`min-h-10 rounded-lg border px-3 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] ${
                    numeralMode === "western"
                      ? "border-[#008A76] bg-[#E9F6F3] text-[#006D5E]"
                      : "border-[#DCE8E5] text-[#52605C]"
                  }`}
                >
                  أرقام غربية (123)
                </button>
                <button
                  type="button"
                  data-testid="cert-numeral-arabic-indic"
                  aria-pressed={numeralMode === "arabic_indic"}
                  onClick={() => setNumeralMode("arabic_indic")}
                  className={`min-h-10 rounded-lg border px-3 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] ${
                    numeralMode === "arabic_indic"
                      ? "border-[#008A76] bg-[#E9F6F3] text-[#006D5E]"
                      : "border-[#DCE8E5] text-[#52605C]"
                  }`}
                >
                  أرقام عربية هندية (١٢٣)
                </button>
              </div>
            </div>

            <div>
              <h2 className="mb-2 flex items-center gap-1 text-sm font-bold text-[#34403D]">
                <UserCheck className="h-4 w-4 text-[#008A76]" aria-hidden="true" /> اختصار الاسم السعودي المركّب
              </h2>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="اختصار اسم المستلم إلى ثلاثي أو رباعي">
                {(
                  [
                    { id: "full", label: "الاسم كاملًا" },
                    { id: "3", label: "ثلاثي (3)" },
                    { id: "4", label: "رباعي (4)" },
                  ] as const
                ).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`cert-name-shorten-${opt.id}`}
                    aria-pressed={nameShortenerMode === opt.id}
                    onClick={() => setNameShortenerMode(opt.id)}
                    className={`min-h-10 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] ${
                      nameShortenerMode === opt.id
                        ? "border-[#008A76] bg-[#E9F6F3] text-[#006D5E]"
                        : "border-[#DCE8E5] text-[#52605C]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {nameShortenerMode !== "full" && formData.recipientName.trim() && (
                <p className="mt-1.5 rounded-lg bg-[#F5F8F7] px-2.5 py-1 text-[11px] text-[#006D5E]">
                  المعروض على الشهادة: <strong>{displayRecipientName}</strong>
                </p>
              )}
            </div>
          </section>

          <section className="space-y-3" aria-labelledby="certificate-details-heading">
            <h2 id="certificate-details-heading" className="text-sm font-bold text-[#34403D]">بيانات الشهادة</h2>
            {[
              { key: "recipientName", label: "اسم المستلم", placeholder: "الاسم الكامل (يدعم الأسماء المركبة مثل عبد الله)" },
              { key: "recipientTitle", label: "صفة المستلم", placeholder: "معلم / طالب / مدير المدرسة..." },
              { key: "reason", label: "نص الشهادة", placeholder: "سبب التكريم...", multiline: true },
              { key: "issuerName", label: "اسم المانح", placeholder: "اسم مدير المدرسة" },
              { key: "issuerTitle", label: "صفة المانح", placeholder: "مدير المدرسة / المشرف" },
              { key: "organization", label: "الجهة", placeholder: "اسم المدرسة / الإدارة" },
              { key: "date", label: "التاريخ", placeholder: "1448/06/15" },
              { key: "certNumber", label: "رقم الشهادة (اختياري)", placeholder: "CERT-001" },
            ].map((field) => (
              <div key={field.key}>
                <label htmlFor={`cert-field-${field.key}`} className="mb-1 block text-xs font-medium text-[#52605C]">
                  {field.label}
                </label>
                {field.multiline ? (
                  <textarea
                    id={`cert-field-${field.key}`}
                    value={(formData as Record<string, string>)[field.key]}
                    onChange={(event) => setFormData((previous) => ({ ...previous, [field.key]: event.target.value }))}
                    placeholder={field.placeholder}
                    rows={3}
                    className="w-full resize-none rounded-lg border border-[#DCE8E5] px-3 py-2 text-sm text-[#28322F] placeholder:text-[#A2AEAA] focus:border-[#008A76] focus:outline-none focus:ring-2 focus:ring-[#008A76]/15"
                  />
                ) : (
                  <input
                    id={`cert-field-${field.key}`}
                    type="text"
                    value={(formData as Record<string, string>)[field.key]}
                    onChange={(event) => setFormData((previous) => ({ ...previous, [field.key]: event.target.value }))}
                    placeholder={field.placeholder}
                    className="w-full rounded-lg border border-[#DCE8E5] px-3 py-2 text-sm text-[#28322F] placeholder:text-[#A2AEAA] focus:border-[#008A76] focus:outline-none focus:ring-2 focus:ring-[#008A76]/15"
                  />
                )}
              </div>
            ))}

            {selectedType.id === "job_performance" && (
              <div className="space-y-2.5 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
                <p className="text-xs font-extrabold text-[#006D5E]">
                  بيانات شهادة الأداء الوظيفي (SERS-CRT-01)
                </p>
                <div>
                  <label htmlFor="cert-field-performanceCycle" className="mb-1 block text-[11px] font-medium text-[#52605C]">
                    دورة الأداء الوظيفي
                  </label>
                  <input
                    id="cert-field-performanceCycle"
                    type="text"
                    value={formData.performanceCycle}
                    onChange={e => setFormData(prev => ({ ...prev, performanceCycle: e.target.value }))}
                    className="w-full rounded-lg border border-[#DCE8E5] bg-white px-3 py-1.5 text-xs text-[#28322F]"
                  />
                </div>
                <div>
                  <label htmlFor="cert-field-evaluationModel" className="mb-1 block text-[11px] font-medium text-[#52605C]">
                    نموذج الأداء الوظيفي
                  </label>
                  <input
                    id="cert-field-evaluationModel"
                    type="text"
                    value={formData.evaluationModel}
                    onChange={e => setFormData(prev => ({ ...prev, evaluationModel: e.target.value }))}
                    className="w-full rounded-lg border border-[#DCE8E5] bg-white px-3 py-1.5 text-xs text-[#28322F]"
                  />
                </div>
                <div>
                  <label htmlFor="cert-field-evidenceCoverage" className="mb-1 block text-[11px] font-medium text-[#52605C]">
                    نسبة اكتمال الشواهد المعتمدة
                  </label>
                  <input
                    id="cert-field-evidenceCoverage"
                    type="text"
                    value={formData.evidenceCoverage}
                    onChange={e => setFormData(prev => ({ ...prev, evidenceCoverage: e.target.value }))}
                    className="w-full rounded-lg border border-[#DCE8E5] bg-white px-3 py-1.5 text-xs text-[#28322F]"
                  />
                </div>
              </div>
            )}

            {(selectedType.id === "training" || selectedStructure.hasTranscriptTable) && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label htmlFor="cert-field-trainingHours" className="mb-1 block text-[11px] font-bold text-[#34403D]">
                  عدد الساعات التدريبية / التطوعية (هيكل S5)
                </label>
                <input
                  id="cert-field-trainingHours"
                  type="text"
                  value={formData.trainingHours}
                  onChange={e => setFormData(prev => ({ ...prev, trainingHours: e.target.value }))}
                  placeholder="مثال: 10 ساعات"
                  className="w-full rounded-lg border border-[#DCE8E5] bg-white px-3 py-1.5 text-xs text-[#28322F]"
                />
              </div>
            )}

            {selectedType.id === "nafis_family" && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                <label htmlFor="cert-field-studentNameOptional" className="mb-1 block text-[11px] font-bold text-amber-950">
                  اسم الابن / الابنة المشارك في نافس (اختياري)
                </label>
                <input
                  id="cert-field-studentNameOptional"
                  type="text"
                  value={formData.studentNameOptional}
                  onChange={e => setFormData(prev => ({ ...prev, studentNameOptional: e.target.value }))}
                  placeholder="مثال: الطالب فيصل العتيبي — الصف السادس"
                  className="w-full rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs text-[#28322F]"
                />
              </div>
            )}
          </section>

          <div className="mt-5">
            <LetterheadStampPad
              compact
              organizationId={activeOrgId}
              titleAr="الكليشة والختم الشفاف والتوقيع"
              value={{
                letterhead: {
                  ministryHeader: "المملكة العربية السعودية — وزارة التعليم",
                  educationRegion: brandingAssets?.letterhead.educationRegion ?? "",
                  schoolName: formData.organization,
                  schoolCode: brandingAssets?.letterhead.schoolCode ?? "",
                  showMinistryLogo: true,
                },
                transparentStampDataUrl: brandingAssets?.transparentStampDataUrl,
                signatureDataUrl: brandingAssets?.signatureDataUrl,
              }}
              onChange={(next) => {
                setBrandingAssets(next);
                if (next.letterhead.schoolName.trim() && !formData.organization.trim()) {
                  setFormData(prev => ({ ...prev, organization: next.letterhead.schoolName.trim() }));
                }
              }}
            />
          </div>

          <div className="mt-6 flex gap-3 border-t border-[#E4EFEC] pt-5">
            <button
              type="button"
              onClick={handleExportPDF}
              disabled={isExporting || !truthSlotPreflight.valid}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#006D5E] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#00594D] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-2"
            >
              <Download className="h-4 w-4" />
              {isExporting ? "جاري التصدير..." : "تحميل PDF"}
            </button>
            <button type="button" onClick={() => printElement("cert-preview")} className="flex items-center justify-center gap-2 rounded-lg border border-[#DCE8E5] bg-white px-4 py-2.5 text-sm font-bold text-[#45534F] transition-colors hover:bg-[#F5F8F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008A76] focus-visible:ring-offset-2">
              <Printer className="h-4 w-4" /> طباعة
            </button>
          </div>
        </aside>

        <main className="relative flex min-w-0 flex-1 items-center justify-start overflow-auto bg-[#EEF3F1] p-5 pt-11 sm:justify-center sm:p-8 lg:p-12">
          <p className="absolute right-5 top-3 z-30 rounded-full bg-white px-3 py-1 text-[11px] font-medium text-[#52605C] shadow-sm sm:hidden">
            اسحب أفقيًا لمعاينة الشهادة كاملة
          </p>
          <div
            id="cert-preview"
            data-structure-id={selectedStructure.id}
            data-structure-code={selectedStructure.code}
            data-cert-code={selectedType.catalogCode}
            className={`relative ${
              selectedStructure.orientation === "portrait"
                ? "aspect-[1/1.414]"
                : "aspect-[1.414/1]"
            } w-[720px] max-w-none shrink-0 overflow-hidden bg-white shadow-[0_18px_50px_rgba(40,63,58,0.18)] sm:w-full ${
              selectedStructure.orientation === "portrait" ? "sm:max-w-[660px]" : "sm:max-w-[920px]"
            }`}
            style={{ background: t.bg, fontFamily: "'Cairo', 'Tajawal', sans-serif" }}
            dir={language === "ar" ? "rtl" : "ltr"}
          >
            <div className="absolute inset-x-0 top-0 z-20 h-1.5" style={{ background: `linear-gradient(to left, ${t.gradientStart}, ${t.gradientMid}, ${t.gradientEnd})` }} />

            {/* Base print-safe ministerial border (kept across structures for reliable A4 bleed safety) */}
            <div
              className="absolute"
              style={{
                inset: "34px",
                border:
                  selectedStructure.id === "S6_FAMILY_PARTNERSHIP_HONOR"
                    ? `3px double ${t.borderColor}`
                    : `2px solid ${t.borderColor}`,
                borderRadius: selectedStructure.id === "S6_FAMILY_PARTNERSHIP_HONOR" ? "18px" : "2px",
              }}
            />
            <div
              className="absolute"
              style={{
                inset: "43px",
                border:
                  selectedStructure.id === "S6_FAMILY_PARTNERSHIP_HONOR"
                    ? `1.5px dashed ${MOE_COLORS.line}`
                    : `1px solid ${MOE_COLORS.line}`,
                borderRadius: selectedStructure.id === "S6_FAMILY_PARTNERSHIP_HONOR" ? "12px" : "2px",
              }}
            />

            {/* S2 Asymmetric Right Geometric Ribbon (22% sidebar band) */}
            {selectedStructure.hasSidebarRibbon && (
              <div
                aria-hidden="true"
                data-testid="cert-s2-sidebar-ribbon"
                className="absolute inset-y-0 right-0 z-10 w-[21%]"
                style={{
                  background: `linear-gradient(180deg, ${t.gradientStart} 0%, ${t.gradientMid} 70%, ${t.gradientEnd} 100%)`,
                }}
              >
                <div className="flex h-full flex-col items-center justify-between px-3 py-12 text-center text-white">
                  <span className="rounded-full border border-white/30 bg-white/15 px-2.5 py-1 text-[10px] font-bold">
                    {selectedType.catalogCode}
                  </span>
                  <div className="h-24 w-px bg-white/40" />
                  <span className="text-[10px] font-bold opacity-90">{selectedStructure.code}</span>
                </div>
              </div>
            )}

            {/* S1 / S3 / S4 Classic corner brackets */}
            {!selectedStructure.hasSidebarRibbon &&
              ["top-right", "top-left", "bottom-right", "bottom-left"].map((corner) => {
                const isTop = corner.includes("top");
                const isRight = corner.includes("right");
                return (
                  <span
                    key={corner}
                    aria-hidden="true"
                    className="absolute z-10 h-7 w-7"
                    style={{
                      [isTop ? "top" : "bottom"]: "50px",
                      [isRight ? "right" : "left"]: "50px",
                      borderTop: isTop ? `3px solid ${t.borderColor}` : "none",
                      borderBottom: !isTop ? `3px solid ${t.borderColor}` : "none",
                      borderRight: isRight ? `3px solid ${t.borderColor}` : "none",
                      borderLeft: !isRight ? `3px solid ${t.borderColor}` : "none",
                    }}
                  />
                );
              })}

            <div
              className={`relative z-10 grid h-full grid-rows-[auto_1fr_auto] pb-[7%] pt-[7%] ${
                selectedStructure.hasSidebarRibbon
                  ? "pr-[25%] pl-[8%] text-right"
                  : "px-[9%] text-center"
              }`}
            >
              <header
                className={`flex flex-col ${
                  selectedStructure.hasSidebarRibbon ? "items-start" : "items-center"
                }`}
              >
                <div className="mb-2.5 flex min-h-[58px] items-center justify-center gap-3" aria-label="شعار وزارة التعليم">
                  <MoeLogo variant="original" height={54} />
                  {selectedStructure.id === "S3_JOB_PERFORMANCE_OFFICIAL" && (
                    <span className="rounded-lg border border-[#B7DCD5] bg-[#E9F6F3] px-2.5 py-1 text-[10px] font-black text-[#006D5E]">
                      {selectedType.catalogCode} · توثيق الأداء الوظيفي
                    </span>
                  )}
                </div>
                <h2 className="text-[clamp(1.35rem,2.5vw,2.2rem)] font-black tracking-tight" style={{ color: t.headerColor, fontFamily: "'Tajawal', sans-serif" }}>
                  {certificateTitle}
                </h2>
                <div className="mt-2 h-px w-20" style={{ backgroundColor: MOE_COLORS.primary }} />
                {displayOrganization && (
                  <p className="mt-2 text-[clamp(0.65rem,1.1vw,0.85rem)] font-medium" style={{ color: t.accentColor }}>
                    {displayOrganization}
                    {brandingAssets?.letterhead.schoolCode.trim()
                      ? ` · الرقم الوزاري: ${formatCertificateNumerals(brandingAssets.letterhead.schoolCode.trim(), numeralMode, language)}`
                      : ""}
                  </p>
                )}
              </header>

              <section
                className={`flex flex-col justify-center ${
                  selectedStructure.hasSidebarRibbon ? "items-start px-0" : "items-center px-[7%]"
                }`}
                aria-label="نص الشهادة"
              >
                {/* S4 / S6 Medallion Honor Seal */}
                {selectedStructure.hasMedallionSeal && (
                  <div
                    data-testid="cert-medallion-seal"
                    className="mb-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-black"
                    style={{
                      borderColor: t.borderColor,
                      backgroundColor: MOE_COLORS.mist,
                      color: t.headerColor,
                    }}
                  >
                    <Award className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {selectedStructure.id === "S6_FAMILY_PARTNERSHIP_HONOR"
                        ? "وسام الشراكة الأسرية — أسر نافس"
                        : "وسام التميز والتفوق الوطني"}
                    </span>
                  </div>
                )}

                <p className="mb-2 text-[clamp(0.72rem,1.2vw,0.98rem)] leading-relaxed" style={{ color: `${t.textColor}B3` }}>
                  {certificateCopy.intro}
                </p>
                <h3 className="mb-1.5 text-[clamp(1.2rem,2.3vw,1.95rem)] font-black" style={{ color: t.headerColor, fontFamily: "'Tajawal', sans-serif" }}>
                  {displayRecipientName || certificateCopy.recipient}
                </h3>
                {formData.recipientTitle && (
                  <p className="mb-3 text-[clamp(0.66rem,1.05vw,0.84rem)] font-bold" style={{ color: t.accentColor }}>
                    {formatCertificateNumerals(formData.recipientTitle, numeralMode, language)}
                  </p>
                )}
                {selectedType.id === "nafis_family" && formData.studentNameOptional.trim() && (
                  <p className="mb-2.5 rounded-full bg-[#E9F6F3] px-3 py-0.5 text-[11px] font-bold text-[#006D5E]">
                    أسرة الطالب / الطالبة: {formatCertificateNumerals(formData.studentNameOptional, numeralMode, language)}
                  </p>
                )}
                <span className="mb-3 h-0.5 w-16 rounded-full" style={{ background: `linear-gradient(to left, ${t.gradientStart}, ${t.gradientEnd})` }} />
                <p className="max-w-xl text-[clamp(0.78rem,1.3vw,1.02rem)] leading-[1.85]" style={{ color: t.textColor }}>
                  {certificateReason}
                </p>

                {/* S3 Official Job Performance Metrics Strip */}
                {(selectedStructure.hasMetricsStrip && !selectedStructure.hasTranscriptTable) && (
                  <div
                    data-testid="cert-s3-metrics-strip"
                    className="mt-3 grid w-full max-w-lg grid-cols-3 gap-2 rounded-xl border p-2 text-center text-[10px]"
                    style={{ borderColor: MOE_COLORS.line, backgroundColor: "#FBFDFC" }}
                  >
                    <div>
                      <span className="block text-[#66736F]">دورة الأداء</span>
                      <strong style={{ color: t.headerColor }}>
                        {formatCertificateNumerals(formData.performanceCycle || "1448 هـ", numeralMode, language)}
                      </strong>
                    </div>
                    <div className="border-x" style={{ borderColor: MOE_COLORS.line }}>
                      <span className="block text-[#66736F]">النموذج المرجعي</span>
                      <strong className="line-clamp-1" style={{ color: t.headerColor }}>
                        {formatCertificateNumerals(formData.evaluationModel || "11 معيارًا", numeralMode, language)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[#66736F]">تغطية الشواهد</span>
                      <strong style={{ color: t.headerColor }}>
                        {formatCertificateNumerals(formData.evidenceCoverage || "100%", numeralMode, language)}
                      </strong>
                    </div>
                  </div>
                )}

                {/* S5 Structured Training / Volunteering Hours Transcript Box */}
                {selectedStructure.hasTranscriptTable && (
                  <div
                    data-testid="cert-s5-transcript-box"
                    className="mt-4 w-full max-w-md overflow-hidden rounded-lg border text-[11px]"
                    style={{ borderColor: MOE_COLORS.line }}
                  >
                    <div className="grid grid-cols-2 bg-[#E9F6F3] px-3 py-1.5 font-bold text-[#006D5E]">
                      <span>بيان الساعات والتوثيق</span>
                      <span>القيمة المعتمدة</span>
                    </div>
                    <div className="grid grid-cols-2 border-t px-3 py-1.5" style={{ borderColor: MOE_COLORS.line }}>
                      <span>عدد الساعات التدريبية / التطوعية</span>
                      <strong>{formatCertificateNumerals(formData.trainingHours || "4 ساعات", numeralMode, language)}</strong>
                    </div>
                    <div className="grid grid-cols-2 border-t px-3 py-1.5" style={{ borderColor: MOE_COLORS.line }}>
                      <span>الرمز التوثيقي</span>
                      <strong dir="ltr">{selectedType.catalogCode}</strong>
                    </div>
                  </div>
                )}

                {selectedType.disclosureAr && (
                  <p className="mt-2 text-[9px] font-medium text-[#595C61]">
                    {selectedType.disclosureAr}
                  </p>
                )}
              </section>

              <footer className="grid grid-cols-[1fr_auto_1fr] items-end gap-4 text-[clamp(0.55rem,0.95vw,0.75rem)]" aria-label="بيانات الاعتماد">
                <div className="flex flex-col items-start gap-1 text-right">
                  {activeVerifiedQrUrl && qrData ? (
                    <>
                      <div className="rounded bg-white p-1" style={{ outline: `1px solid ${MOE_COLORS.line}` }}>
                        <img src={qrData} alt="رمز تحقق الشهادة المعتمد" className="h-[clamp(2.7rem,5.5vw,4rem)] w-[clamp(2.7rem,5.5vw,4rem)]" />
                      </div>
                      <a
                        href={activeVerifiedQrUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        dir="ltr"
                        className="max-w-[160px] break-all font-mono text-[8px] underline"
                        style={{ color: MOE_COLORS.primaryDark }}
                      >
                        {activeVerifiedQrUrl}
                      </a>
                    </>
                  ) : (
                    <span
                      data-testid="certificate-draft-banner"
                      className="rounded border border-dashed border-amber-500 bg-amber-50 px-2 py-1 text-[9px] font-bold text-amber-900"
                    >
                      {issuedCert?.revoked
                        ? "رمز التحقق مُبطل — غير صالح للتحقق"
                        : "مسودة قابلة للتحرير — غير مُصدرة رسميًا ولا تحمل رمز تحقق بعد"}
                    </span>
                  )}
                  {displayCertNumber && <span className="font-medium" style={{ color: `${t.textColor}A6` }}>{displayCertNumber}</span>}
                </div>
                <div className="relative min-w-[clamp(8rem,18vw,11rem)] text-center">
                  <div className="flex items-center justify-center gap-2 min-h-[34px]">
                    {brandingAssets?.signatureDataUrl && (
                      <img
                        src={brandingAssets.signatureDataUrl}
                        alt="توقيع المانح الشفاف"
                        className="h-9 max-w-[96px] object-contain"
                      />
                    )}
                    {brandingAssets?.transparentStampDataUrl && (
                      <img
                        src={brandingAssets.transparentStampDataUrl}
                        alt="الختم المدرسي الشفاف"
                        className="h-11 w-11 object-contain opacity-90"
                      />
                    )}
                  </div>
                  <div className="mb-1.5 border-t border-dashed pt-1.5" style={{ borderColor: `${t.borderColor}B3` }}>
                    <p className="font-bold" style={{ color: t.headerColor }}>{formData.issuerName || "اسم المانح"}</p>
                    <p className="mt-0.5" style={{ color: `${t.textColor}A6` }}>{formData.issuerTitle || certificateCopy.position}</p>
                  </div>
                </div>
                <div className="text-left">
                  <p style={{ color: `${t.textColor}8C` }}>{certificateCopy.date}</p>
                  <p className="mt-1 font-bold" style={{ color: t.headerColor }}>{displayDate}</p>
                  <p className="mt-1 text-[8px] opacity-70" style={{ color: t.accentColor }}>{certificateCopy.footer}</p>
                </div>
              </footer>
            </div>

            <div className="absolute inset-x-0 bottom-0 z-20" aria-hidden="true">
              <svg viewBox="0 0 920 32" preserveAspectRatio="none" className="block h-5 w-full">
                <defs>
                  <linearGradient id={footerGradId} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor={t.gradientEnd} />
                    <stop offset="50%" stopColor={t.gradientMid} />
                    <stop offset="100%" stopColor={t.gradientStart} />
                  </linearGradient>
                </defs>
                <path d="M0,32 L0,20 C220,2 550,1 920,14 L920,32 Z" fill={`url(#${footerGradId})`} />
              </svg>
              <div className="h-3" style={{ background: `linear-gradient(to left, ${t.gradientStart}, ${t.gradientMid}, ${t.gradientEnd})` }} />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

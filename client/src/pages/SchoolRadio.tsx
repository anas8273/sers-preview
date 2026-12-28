import { privateLocalStorage as localStorage } from "@/lib/private-browser-storage";
/**
 * صانع الإذاعة المدرسية - SERS
 * إنشاء برنامج إذاعة مدرسية متكامل مع:
 * - تعبئة بالذكاء الاصطناعي لكل فقرة
 * - معاينة حية بتصميم احترافي
 * - تصدير PDF
 * - 6 ثيمات/قوالب مختلفة
 */
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft, Radio, Plus, Trash2, Save, Edit3,
  ChevronDown, ChevronUp, Sparkles, BookOpen,
  Mic, Heart, Lightbulb, Clock, Search,
  Copy, Loader2, Eye, Printer, FileDown, Maximize2, Minimize2,
  Star, Quote, ChevronLeft, ZoomIn, ZoomOut, RotateCcw, ScanSearch, CircleCheck, CircleAlert, CloudOff, RefreshCw, Cloud
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { aiFailureMessage } from "@/lib/ai-feedback";
import TemplateSelector, { THEMES, type ThemeConfig } from "@/components/TemplateSelector";
import { exportToPDF, printElement } from "@/lib/pdf-export";
import { usePreviewScale } from "@/hooks/usePreviewScale";
import {
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
  type ReportFieldDefinition,
} from "@shared/report-projection";
import { reportFontFamily } from "@shared/report-appearance";

const A4_WIDTH_PX = 793.7;
const DEFAULT_RADIO_REPORT_TEMPLATE = REPORT_TEMPLATE_DEFINITIONS.custom;

// ═══════════════════════════════════════════════════════════════
// Types & Data
// ═══════════════════════════════════════════════════════════════

export interface RadioSegment {
  id: string;
  type: SegmentType;
  title: string;
  content: string;
  presenter?: string;
}

type SegmentType = "quran" | "hadith" | "wisdom" | "poem" | "info" | "news" | "dua" | "custom";

export interface SavedRadio {
  id: string;
  title: string;
  date: string;
  theme: string;
  themeId: string;
  fontFamily: string;
  segments: RadioSegment[];
  createdAt: number;
  cloudWorkId?: number;
}

interface RadioUnsavedDraft {
  programId: string | null;
  cloudWorkId?: number;
  title: string;
  date: string;
  radioTheme: string;
  themeId: string;
  fontFamily: string;
  segments: RadioSegment[];
  updatedAt: number;
}

export interface RadioReadinessCheck {
  id: string;
  label: string;
  recommendation: string;
  complete: boolean;
  weight: number;
}

export function calculateRadioReadiness(title: string, date: string, segments: RadioSegment[]) {
  const checks: RadioReadinessCheck[] = [
    { id: "title", label: "عنوان البرنامج", recommendation: "اكتب عنواناً واضحاً للإذاعة يعكس موضوعها أو مناسبتها.", complete: title.trim().length >= 4, weight: 10 },
    { id: "date", label: "تاريخ الإذاعة", recommendation: "أضف تاريخ تقديم البرنامج لتوثيق الإذاعة وأرشفتها.", complete: Boolean(date.trim()), weight: 10 },
    { id: "segments", label: "عدد الفقرات", recommendation: "أضف ثلاث فقرات على الأقل لتكوين برنامج إذاعي متوازن.", complete: segments.length >= 3, weight: 20 },
    { id: "content", label: "محتوى الفقرات", recommendation: "أكمل محتوى كل فقرة بما لا يقل عن 20 حرفاً قبل التقديم.", complete: segments.length >= 3 && segments.every((segment) => segment.content.trim().length >= 20), weight: 35 },
    { id: "variety", label: "تنوع الفقرات", recommendation: "نوّع ثلاث فئات من الفقرات على الأقل لتحسين انسيابية البرنامج.", complete: new Set(segments.map((segment) => segment.type)).size >= 3, weight: 15 },
    { id: "presenters", label: "توزيع التقديم", recommendation: "عيّن مقدمين لفقرتين على الأقل ليسهل تنظيم التنفيذ الصباحي.", complete: segments.filter((segment) => segment.presenter?.trim()).length >= 2, weight: 10 },
  ];
  return { score: checks.reduce((total, check) => total + (check.complete ? check.weight : 0), 0), checks, completed: checks.filter((check) => check.complete).length };
}

export function normalizeRadioArabicSearch(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .trim();
}

/**
 * Serializes a SchoolRadio program into rich `reportDraft.save` fields so cloud saves
 * update a single work item in-place with full segment text instead of empty stubs (P1-06).
 */
export function buildSchoolRadioReportFields(input: {
  title: string;
  date: string;
  radioTheme: string;
  segments: RadioSegment[];
}): Record<string, string> {
  const fields: Record<string, string> = {};
  const summaryLines = [
    input.title.trim() ? `عنوان البرنامج: ${input.title.trim()}` : "",
    input.radioTheme.trim() ? `الموضوع: ${input.radioTheme.trim()}` : "",
    input.date.trim() ? `التاريخ: ${input.date.trim()}` : "",
    `عدد الفقرات: ${input.segments.length}`,
  ].filter(Boolean);
  if (summaryLines.length > 0) fields.summary = summaryLines.join("\n").slice(0, 19_000);

  const presenters = Array.from(
    new Set(input.segments.map(s => s.presenter?.trim()).filter((p): p is string => Boolean(p))),
  );
  if (presenters.length > 0) {
    fields.audience = `المقدمون: ${presenters.join("، ")}`.slice(0, 19_000);
  }

  const segmentsText = input.segments
    .map((seg, idx) => {
      const header = `${idx + 1}. ${seg.title.trim() || "فقرة"}${seg.presenter?.trim() ? ` (تقديم: ${seg.presenter.trim()})` : ""}`;
      return `${header}\n${seg.content.trim() || "..."}`;
    })
    .join("\n\n");
  if (segmentsText) fields.implementation = segmentsText.slice(0, 19_000);

  return fields;
}

export function buildSchoolRadioReportDraftSaveInput(params: {
  workItemId: number;
  expectedRevision: number;
  program: {
    title: string;
    date: string;
    radioTheme: string;
    fontFamily?: string;
    segments: RadioSegment[];
  };
  existingDraft?: {
    templateId?: string;
    templateVersionId?: string;
    themeId?: string;
    fontFamily?: string;
    fieldDefinitions?: readonly ReportFieldDefinition[];
  } | null;
}) {
  const existing = params.existingDraft;
  const defs = existing?.fieldDefinitions?.length
    ? existing.fieldDefinitions
    : DEFAULT_RADIO_REPORT_TEMPLATE.fields;
  const fieldDefinitions = defs.map(field => ({
    key: field.key,
    label: field.label,
    type: field.type,
    ...(field.placeholder !== undefined ? { placeholder: field.placeholder } : {}),
    ...(field.options ? { options: [...field.options] } : {}),
    ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}),
    ...(field.rows !== undefined ? { rows: field.rows } : {}),
  }));
  const allowedKeys = new Set(fieldDefinitions.map(f => f.key));
  const fields = Object.fromEntries(
    Object.entries(buildSchoolRadioReportFields(params.program)).filter(
      ([key, value]) => allowedKeys.has(key) && value.trim().length > 0,
    ),
  );
  return {
    workItemId: params.workItemId,
    expectedRevision: params.expectedRevision,
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId: existing?.templateId || DEFAULT_RADIO_REPORT_TEMPLATE.id,
    templateVersionId:
      existing?.templateVersionId ||
      `${DEFAULT_RADIO_REPORT_TEMPLATE.id}@${DEFAULT_RADIO_REPORT_TEMPLATE.version}`,
    themeId: existing?.themeId || "classic",
    fontFamily: reportFontFamily(params.program.fontFamily ?? existing?.fontFamily, "Cairo"),
    fieldDefinitions,
    fields,
    evidenceAssetIds: [] as number[],
  };
}

const SEGMENT_TYPES: { id: SegmentType; label: string; icon: React.ComponentType<any>; color: string; defaultTitle: string }[] = [
  { id: "quran", label: "القرآن الكريم", icon: BookOpen, color: "#0d9488", defaultTitle: "آيات من الذكر الحكيم" },
  { id: "hadith", label: "الحديث الشريف", icon: Star, color: "#7c3aed", defaultTitle: "من السنة النبوية" },
  { id: "wisdom", label: "حكمة اليوم", icon: Lightbulb, color: "#ea580c", defaultTitle: "حكمة اليوم" },
  { id: "poem", label: "فقرة شعرية", icon: Quote, color: "#2563eb", defaultTitle: "أبيات شعرية" },
  { id: "info", label: "هل تعلم", icon: Sparkles, color: "#059669", defaultTitle: "هل تعلم؟" },
  { id: "news", label: "أخبار المدرسة", icon: Radio, color: "#dc2626", defaultTitle: "أخبار المدرسة" },
  { id: "dua", label: "دعاء", icon: Heart, color: "#8b5cf6", defaultTitle: "دعاء الختام" },
  { id: "custom", label: "فقرة مخصصة", icon: Edit3, color: "#64748b", defaultTitle: "فقرة مخصصة" },
];

const RADIO_THEMES = [
  "العلم والمعرفة", "الأخلاق والقيم", "الوطن والانتماء", "البيئة والصحة",
  "التقنية والابتكار", "اليوم الوطني", "يوم المعلم", "بداية العام الدراسي",
  "الاختبارات والاستعداد", "السلامة المرورية", "حقوق الطفل", "مخصص",
];

const STORAGE_KEY = "sers-radio-programs";
const ACTIVE_DRAFT_KEY = "sers-radio-active-draft";
function loadPrograms(): SavedRadio[] { try { const s = localStorage.getItem(STORAGE_KEY); if (s) return JSON.parse(s); } catch {} return []; }
function saveProgramsToStorage(programs: SavedRadio[]) { return localStorage.setItemDurably(STORAGE_KEY, JSON.stringify(programs)); }
function loadUnsavedDraft(): RadioUnsavedDraft | null {
  try {
    const raw = localStorage.getItem(ACTIVE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RadioUnsavedDraft>;
    if (!parsed || !Array.isArray(parsed.segments)) return null;
    return parsed as RadioUnsavedDraft;
  } catch {
    return null;
  }
}
function clearUnsavedDraft() {
  try { localStorage.removeItem(ACTIVE_DRAFT_KEY); } catch {}
}
function generateId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// ═══════════════════════════════════════════════════════════════
// Preview Component
// ═══════════════════════════════════════════════════════════════

function RadioPreview({
  title, date, radioTheme, segments, theme, fontFamily,
}: {
  title: string; date: string; radioTheme: string; segments: RadioSegment[];
  theme: ThemeConfig; fontFamily: string;
}) {
  const today = new Date().toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" });

  return (
    <div style={{ width: "210mm", minHeight: "297mm", fontFamily: `'${fontFamily}', sans-serif`, direction: "rtl", background: "#fff" }}>
      {/* Header */}
      <div data-pdf-header style={{
        background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`,
        color: theme.headerText, padding: "28px 32px", textAlign: "center",
      }}>
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: "12px", marginBottom: "8px" }}>
          <div style={{ width: "40px", height: "2px", backgroundColor: "rgba(255,255,255,0.4)" }} />
          <div style={{ fontSize: "11px", opacity: 0.8, letterSpacing: "2px" }}>بسم الله الرحمن الرحيم</div>
          <div style={{ width: "40px", height: "2px", backgroundColor: "rgba(255,255,255,0.4)" }} />
        </div>
        <h1 style={{ fontSize: "24px", fontWeight: "800", margin: "8px 0 4px", fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>{title}</h1>
        <p style={{ fontSize: "12px", opacity: 0.85, margin: "4px 0" }}>
          {radioTheme && `موضوع: ${radioTheme}`}
          {date && ` | التاريخ: ${date}`}
        </p>
        <p style={{ fontSize: "10px", opacity: 0.6, margin: "4px 0 0" }}>نظام السجلات التعليمية الذكي - SERS</p>
      </div>

      {/* Body */}
      <div style={{ padding: "24px 32px" }}>
        {segments.map((seg, idx) => {
          const segType = SEGMENT_TYPES.find((s) => s.id === seg.type);
          const segColor = segType?.color || theme.primaryColor;
          return (
            <div key={seg.id} style={{ marginBottom: "20px" }}>
              {/* Segment Header */}
              <div style={{
                display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px",
                paddingBottom: "6px", borderBottom: `2px solid ${theme.borderColor}`,
              }}>
                <div style={{
                  width: "28px", height: "28px", borderRadius: "8px",
                  backgroundColor: segColor + "15", display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: "12px", fontWeight: "700", color: segColor,
                }}>
                  {idx + 1}
                </div>
                <h3 data-pdf-accent style={{
                  fontSize: "14px", fontWeight: "700", color: theme.primaryColor, margin: 0,
                  fontFamily: `'Tajawal', '${fontFamily}', sans-serif`,
                }}>
                  {seg.title}
                </h3>
                {seg.presenter && (
                  <span style={{ fontSize: "10px", color: "#9ca3af", marginRight: "auto" }}>
                    تقديم: {seg.presenter}
                  </span>
                )}
              </div>
              {/* Segment Content */}
              <p style={{
                fontSize: "13px", lineHeight: "2", color: "#374151", margin: 0,
                whiteSpace: "pre-wrap", paddingRight: "38px",
              }}>
                {seg.content || "..."}
              </p>
            </div>
          );
        })}

        {segments.length === 0 && (
          <div style={{ textAlign: "center", padding: "40px 0", color: "#9ca3af" }}>
            <p style={{ fontSize: "14px" }}>لم يتم إضافة فقرات بعد</p>
          </div>
        )}
      </div>

      {/* Footer */}
      <div style={{
        borderTop: `2px solid ${theme.borderColor}`, padding: "12px 32px",
        display: "flex", justifyContent: "space-between", fontSize: "10px", color: "#9ca3af",
      }}>
        <span>تم إنشاؤه بواسطة منصة SERS</span>
        <span>{today}</span>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// Main Component
// ═══════════════════════════════════════════════════════════════

export default function SchoolRadio() {
  const [, navigate] = useLocation();
  const [view, setView] = useState<"list" | "editor" | "preview">("list");
  const [programs, setPrograms] = useState<SavedRadio[]>(loadPrograms);
  const [recoverableDraft, setRecoverableDraft] = useState<RadioUnsavedDraft | null>(loadUnsavedDraft);
  const [currentProgram, setCurrentProgram] = useState<SavedRadio | null>(null);
  const [title, setTitle] = useState("الإذاعة المدرسية");
  const [date, setDate] = useState("");
  const [radioTheme, setRadioTheme] = useState("العلم والمعرفة");
  const [segments, setSegments] = useState<RadioSegment[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTheme, setSelectedTheme] = useState<ThemeConfig>(THEMES[0]);
  const [selectedFont, setSelectedFont] = useState("Cairo");
  const [aiLoading, setAiLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [cloudSyncState, setCloudSyncState] = useState<"idle" | "saving" | "synced" | "local_only_error">("idle");
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [autoSaveSavedAt, setAutoSaveSavedAt] = useState<number | null>(null);
  const skipNextAutoSaveRef = useRef(true);
  const readiness = useMemo(() => calculateRadioReadiness(title, date, segments), [title, date, segments]);

  const { containerRef: previewContainerRef, pageRef: previewPageRef, previewScale, wrapperWidth, wrapperHeight, zoomLevel, zoomIn, zoomOut, resetZoom } = usePreviewScale();

  const utils = trpc.useUtils();
  const generateRadioMutation = trpc.genAI.generateRadio.useMutation();
  const createCloudWorkMutation = trpc.domain.work.create.useMutation();
  const updateCloudWorkMutation = trpc.domain.work.update.useMutation();
  const saveReportDraftMutation = trpc.domain.reportDraft.save.useMutation();

  // Debounced encrypted local draft auto-save while editing
  useEffect(() => {
    if (view !== "editor") return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        const draft: RadioUnsavedDraft = {
          programId: currentProgram?.id ?? null,
          cloudWorkId: currentProgram?.cloudWorkId,
          title,
          date,
          radioTheme,
          themeId: selectedTheme.id,
          fontFamily: selectedFont,
          segments,
          updatedAt: Date.now(),
        };
        localStorage.setItem(ACTIVE_DRAFT_KEY, JSON.stringify(draft));
        setAutoSaveSavedAt(draft.updatedAt);
      } catch {
        // Best-effort draft backup
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [view, currentProgram?.id, currentProgram?.cloudWorkId, title, date, radioTheme, selectedTheme.id, selectedFont, segments]);

  const restoreUnsavedDraft = useCallback(() => {
    if (!recoverableDraft) return;
    const existing = recoverableDraft.programId
      ? programs.find(p => p.id === recoverableDraft.programId) ?? null
      : null;
    skipNextAutoSaveRef.current = true;
    setTitle(recoverableDraft.title);
    setDate(recoverableDraft.date);
    setRadioTheme(recoverableDraft.radioTheme);
    setSegments(recoverableDraft.segments);
    setCurrentProgram(existing);
    const t = THEMES.find(th => th.id === recoverableDraft.themeId);
    if (t) setSelectedTheme(t);
    if (recoverableDraft.fontFamily) setSelectedFont(recoverableDraft.fontFamily);
    setCloudSyncState("idle");
    setCloudSyncError(null);
    setRecoverableDraft(null);
    setView("editor");
    toast.success("تمت استعادة مسودة الإذاعة غير المحفوظة");
  }, [programs, recoverableDraft]);

  const startNew = useCallback(() => {
    skipNextAutoSaveRef.current = true;
    setTitle("الإذاعة المدرسية");
    setDate("");
    setRadioTheme("العلم والمعرفة");
    setSegments([
      { id: generateId(), type: "quran", title: "آيات من الذكر الحكيم", content: "", presenter: "" },
      { id: generateId(), type: "hadith", title: "من السنة النبوية", content: "", presenter: "" },
      { id: generateId(), type: "wisdom", title: "حكمة اليوم", content: "", presenter: "" },
      { id: generateId(), type: "info", title: "هل تعلم؟", content: "", presenter: "" },
      { id: generateId(), type: "dua", title: "دعاء الختام", content: "", presenter: "" },
    ]);
    setCurrentProgram(null);
    setCloudSyncState("idle");
    setCloudSyncError(null);
    setAutoSaveSavedAt(null);
    setView("editor");
  }, []);

  const editProgram = useCallback((prog: SavedRadio) => {
    skipNextAutoSaveRef.current = true;
    setTitle(prog.title);
    setDate(prog.date);
    setRadioTheme(prog.theme);
    setSegments(prog.segments);
    setCurrentProgram(prog);
    setCloudSyncState(prog.cloudWorkId ? "synced" : "idle");
    setCloudSyncError(null);
    setAutoSaveSavedAt(null);
    const theme = THEMES.find((t) => t.id === prog.themeId);
    if (theme) setSelectedTheme(theme);
    if (prog.fontFamily) setSelectedFont(prog.fontFamily);
    setView("editor");
  }, []);

  const addSegment = useCallback((type: SegmentType) => {
    const segType = SEGMENT_TYPES.find((s) => s.id === type);
    if (!segType) return;
    setSegments((prev) => [...prev, { id: generateId(), type, title: segType.defaultTitle, content: "", presenter: "" }]);
  }, []);

  const updateSegment = useCallback((id: string, field: keyof RadioSegment, value: string) => {
    setSegments((prev) => prev.map((s) => s.id === id ? { ...s, [field]: value } : s));
  }, []);

  const removeSegment = useCallback((id: string) => {
    setSegments((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const moveSegment = useCallback((index: number, dir: "up" | "down") => {
    setSegments((prev) => {
      const arr = [...prev];
      const target = dir === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= arr.length) return prev;
      [arr[index], arr[target]] = [arr[target], arr[index]];
      return arr;
    });
  }, []);

  const syncRadioToCloud = useCallback(async (prog: SavedRadio): Promise<number> => {
    const workTitle = `إذاعة مدرسية: ${prog.title || prog.theme}`.slice(0, 180);
    let targetWorkId = prog.cloudWorkId;
    let expectedRevision = 0;
    let existingDraftContract: {
      templateId?: string;
      templateVersionId?: string;
      themeId?: string;
      fontFamily?: string;
      fieldDefinitions?: readonly ReportFieldDefinition[];
    } | null = null;

    if (targetWorkId) {
      const existingDraft = await utils.domain.reportDraft.get
        .fetch({ workItemId: targetWorkId })
        .catch(() => null);
      if (existingDraft) {
        expectedRevision = existingDraft.draft.revision;
        existingDraftContract = existingDraft.draft;
        await updateCloudWorkMutation.mutateAsync({ id: targetWorkId, title: workTitle });
      } else {
        targetWorkId = undefined;
      }
    }

    if (!targetWorkId) {
      const created = await createCloudWorkMutation.mutateAsync({
        type: "report",
        title: workTitle,
        ownerType: "personal",
      });
      if (!created?.id) throw new Error("تعذّر إنشاء سجل الإذاعة في السحابة");
      targetWorkId = created.id;
      expectedRevision = 0;
    }

    await saveReportDraftMutation.mutateAsync(
      buildSchoolRadioReportDraftSaveInput({
        workItemId: targetWorkId,
        expectedRevision,
        program: {
          title: prog.title,
          date: prog.date,
          radioTheme: prog.theme,
          fontFamily: prog.fontFamily,
          segments: prog.segments,
        },
        existingDraft: existingDraftContract,
      }),
    );
    await utils.domain.work.list.invalidate();
    return targetWorkId;
  }, [createCloudWorkMutation, saveReportDraftMutation, updateCloudWorkMutation, utils.domain.reportDraft.get, utils.domain.work.list]);

  const handleSave = useCallback(async () => {
    setCloudSyncError(null);
    const now = Date.now();
    let savedProg: SavedRadio;
    let updatedPrograms: SavedRadio[];

    try {
      if (currentProgram) {
        savedProg = {
          ...currentProgram,
          title,
          date,
          theme: radioTheme,
          themeId: selectedTheme.id,
          fontFamily: selectedFont,
          segments,
          createdAt: now,
        };
        updatedPrograms = programs.map((p) => (p.id === currentProgram.id ? savedProg : p));
      } else {
        savedProg = {
          id: generateId(),
          title,
          date,
          theme: radioTheme,
          themeId: selectedTheme.id,
          fontFamily: selectedFont,
          segments,
          createdAt: now,
        };
        updatedPrograms = [savedProg, ...programs];
      }
      await saveProgramsToStorage(updatedPrograms);
      clearUnsavedDraft();
      setRecoverableDraft(null);
      setPrograms(updatedPrograms);
      setCurrentProgram(savedProg);
    } catch {
      toast.error("تعذر الحفظ على الجهاز. أبق الصفحة مفتوحة وأعد المحاولة.");
      return;
    }

    setCloudSyncState("saving");
    try {
      const wasUpdate = Boolean(savedProg.cloudWorkId);
      const cloudWorkId = await syncRadioToCloud(savedProg);
      const withCloudId: SavedRadio = { ...savedProg, cloudWorkId };
      const syncedList = updatedPrograms.map(p => (p.id === savedProg.id ? withCloudId : p));
      await saveProgramsToStorage(syncedList).catch(() => undefined);
      setPrograms(syncedList);
      setCurrentProgram(withCloudId);
      setCloudSyncState("synced");
      toast.success(
        wasUpdate
          ? `تم تحديث البرنامج محليًا وسحابيًا (#${cloudWorkId}) دون تكرار`
          : `تم حفظ البرنامج محليًا وسحابيًا بنجاح (#${cloudWorkId})`,
      );
    } catch (err: any) {
      const message = err?.message || "تعذّر حفظ النسخة السحابية حاليًا.";
      setCloudSyncState("local_only_error");
      setCloudSyncError(message);
      toast.warning("حُفظ برنامج الإذاعة محليًا فقط — تعذّر الحفظ السحابي. يمكنك إعادة المحاولة.");
    }

    if (readiness.score < 100) {
      toast.info(`حُفظ البرنامج كمسودة. أكمل ${readiness.checks.filter((check) => !check.complete).length} عناصر قبل التصدير.`);
    }
  }, [currentProgram, programs, title, date, radioTheme, selectedTheme, selectedFont, segments, readiness, syncRadioToCloud]);

  const handleDelete = useCallback(async (id: string) => {
    try {
    const updated = programs.filter((p) => p.id !== id);
    await saveProgramsToStorage(updated);
    setPrograms(updated);
    toast.success("تم حذف البرنامج");
    } catch { toast.error("تعذر حفظ الحذف على الجهاز."); }
  }, [programs]);

  const handleAIFill = useCallback(async () => {
    if (segments.length === 0) { toast.error("أضف فقرات أولاً"); return; }
    setAiLoading(true);
    try {
      const result = await generateRadioMutation.mutateAsync({
        theme: radioTheme,
        segments: segments.map((s) => s.title),
        additionalNotes: title !== "الإذاعة المدرسية" ? title : undefined,
      });
      if (result.success && result.segments) {
        setSegments((prev) => prev.map((seg, i) => {
          const aiSeg = result.segments[i];
          if (aiSeg && (!seg.content || seg.content.trim() === "")) {
            return { ...seg, content: aiSeg.content, title: aiSeg.title || seg.title };
          }
          return seg;
        }));
        toast.success("تم توليد المحتوى بالذكاء الاصطناعي بنجاح");
      }
    } catch (err) {
      toast.error(aiFailureMessage(err));
    } finally {
      setAiLoading(false);
    }
  }, [segments, radioTheme, title, generateRadioMutation]);

  const handleExportPDF = useCallback(async () => {
    if (readiness.score < 100) {
      toast.error(`أكمل عناصر الجاهزية قبل التصدير: ${readiness.checks.filter((check) => !check.complete).map((check) => check.label).join("، ")}`);
      return;
    }
    setExporting(true);
    try {
      await exportToPDF("radio-preview-content", `${title}.pdf`);
      toast.success("تم تصدير PDF بنجاح");
    } catch { toast.error("حدث خطأ أثناء التصدير"); }
    finally { setExporting(false); }
  }, [title, readiness]);

  const handlePrint = useCallback(() => {
    try { printElement("radio-preview-content"); } catch { toast.error("حدث خطأ أثناء الطباعة"); }
  }, []);

  const copyToClipboard = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("تم النسخ");
    } catch {
      toast.error("تعذر النسخ تلقائيًا");
    }
  }, []);

  const filteredPrograms = useMemo(() => {
    const q = normalizeRadioArabicSearch(searchQuery);
    if (!q) return programs;
    return programs.filter((p) =>
      normalizeRadioArabicSearch(p.title).includes(q) ||
      normalizeRadioArabicSearch(p.theme).includes(q),
    );
  }, [programs, searchQuery]);

  return (
    <div className="min-h-screen pb-20 lg:pb-0 bg-[#F8FAFC]" dir="rtl">
      {/* Header */}
      <div className="w-full bg-gradient-to-l from-teal-700 via-teal-600 to-emerald-500">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
          <button type="button" onClick={() => navigate("/")} className="flex items-center gap-2 text-white/70 hover:text-white mb-3 transition-colors">
            <ChevronLeft className="w-4 h-4" />
            <span className="text-sm">العودة للرئيسية</span>
          </button>
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/15 backdrop-blur-sm flex items-center justify-center">
              <Radio className="w-7 h-7 text-white" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black text-white" style={{ fontFamily: "'Tajawal', sans-serif" }}>صانع الإذاعة المدرسية</h1>
              <p className="text-white/80 text-sm mt-1">إنشاء برنامج إذاعة مدرسية متكامل مع دعم الذكاء الاصطناعي</p>
            </div>
          </div>
        </div>
      </div>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <>
          {/* ═══ List View ═══ */}
          {view === "list" && (
            <div key="list">
              {recoverableDraft && (
                <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs text-teal-950">
                  <div>
                    <p className="font-bold">توجد مسودة إذاعة غير محفوظة: «{recoverableDraft.title || "إذاعة مدرسية"}»</p>
                    <p className="text-[11px] text-teal-800 mt-0.5">حُفظت تلقائيًا محليًا قبل مغادرة الصفحة.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" size="sm" onClick={restoreUnsavedDraft} className="bg-teal-700 hover:bg-teal-800 text-white text-xs h-8">
                      استعادة المسودة
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => { clearUnsavedDraft(); setRecoverableDraft(null); }} className="text-xs h-8">
                      تجاهل
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
                <h2 className="text-lg font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>برامج الإذاعة</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-48">
                    <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input type="text" placeholder="بحث..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pr-10 pl-3 py-2 rounded-lg bg-white border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <Button onClick={startNew} className="gap-1 bg-teal-600 hover:bg-teal-700 text-white">
                    <Plus className="w-4 h-4" /> إذاعة جديدة
                  </Button>
                </div>
              </div>
              {filteredPrograms.length === 0 ? (
                <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
                  <Radio className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500 font-medium">لا توجد برامج إذاعة محفوظة</p>
                  <Button onClick={startNew} variant="outline" size="sm" className="mt-3 gap-1"><Plus className="w-4 h-4" /> إنشاء إذاعة جديدة</Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredPrograms.map((prog) => (
                    <div key={prog.id} className="bg-white rounded-xl border border-gray-100 p-5 group">
                      <div className="flex items-start justify-between mb-3">
                        <div>
                          <h3 className="font-bold text-gray-800 text-sm">{prog.title}</h3>
                          <p className="text-xs text-gray-400 mt-1">{prog.theme} · {prog.segments.length} فقرات · {new Date(prog.createdAt).toLocaleDateString("ar-SA")}</p>
                        </div>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button type="button" aria-label="تعديل البرنامج" onClick={() => editProgram(prog)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"><Edit3 className="w-4 h-4" /></button>
                          <button type="button" aria-label="حذف البرنامج" onClick={() => handleDelete(prog.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-400"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {prog.segments.slice(0, 5).map((seg) => {
                          const segType = SEGMENT_TYPES.find((s) => s.id === seg.type);
                          return <span key={seg.id} className="px-2 py-0.5 rounded-full text-[10px] font-medium" style={{ backgroundColor: (segType?.color || "#64748b") + "12", color: segType?.color }}>{seg.title}</span>;
                        })}
                        {prog.segments.length > 5 && <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-500">+{prog.segments.length - 5}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ═══ Editor View ═══ */}
          {view === "editor" && (
            <div key="editor">
              <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
                <button type="button" onClick={() => setView("list")} className="flex items-center gap-2 text-gray-500 hover:text-gray-700">
                  <ArrowLeft className="w-4 h-4" /><span className="text-sm">العودة للقائمة</span>
                </button>
                <div className="flex items-center gap-2 flex-wrap">
                  {autoSaveSavedAt && (
                    <span role="status" className="text-[11px] text-teal-700 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg font-bold">
                      حُفظت المسودة محليًا تلقائيًا
                    </span>
                  )}
                  <Button onClick={handleAIFill} variant="outline" size="sm" disabled={aiLoading}
                    className="gap-1.5 border-purple-200 text-purple-600 hover:bg-purple-50">
                    {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    {aiLoading ? "جاري التوليد..." : "تعبئة بالذكاء الاصطناعي"}
                  </Button>
                  <Button onClick={() => void handleSave()} disabled={cloudSyncState === "saving"} variant="outline" size="sm" className="gap-1">
                    {cloudSyncState === "saving" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    {currentProgram?.cloudWorkId ? "تحديث الحفظ" : "حفظ"}
                  </Button>
                  <Button onClick={() => setView("preview")} size="sm" className="gap-1 bg-teal-600 hover:bg-teal-700 text-white">
                    <Eye className="w-4 h-4" /> معاينة وتصدير
                  </Button>
                </div>
              </div>

              {cloudSyncState === "local_only_error" && (
                <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                  <div className="flex items-start gap-2">
                    <CloudOff className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                    <div>
                      <p className="font-bold">تم الحفظ محليًا فقط — تعذّرت المزامنة السحابية</p>
                      {cloudSyncError && <p className="mt-0.5 text-[11px] text-amber-900">{cloudSyncError}</p>}
                    </div>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => void handleSave()} className="gap-1.5 border-amber-400 bg-white text-amber-950 hover:bg-amber-100 text-xs">
                    <RefreshCw className="h-3.5 w-3.5" /> إعادة محاولة الحفظ السحابي
                  </Button>
                </div>
              )}
              {cloudSyncState === "synced" && currentProgram?.cloudWorkId && (
                <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900">
                  <Cloud className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>البرنامج متزامن في أعمالك السحابية (عمل #{currentProgram.cloudWorkId}) — يتم التحديث في نفس السجل دون تكرار.</span>
                </div>
              )}

              {/* Theme Selector */}
              <div className="mb-4">
                <TemplateSelector selectedTheme={selectedTheme} onThemeChange={setSelectedTheme} selectedFont={selectedFont} onFontChange={setSelectedFont} compact />
              </div>

              <section className="mb-4 overflow-hidden rounded-xl border border-violet-100 bg-gradient-to-l from-violet-50 to-white p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3"><div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-violet-100 text-violet-700"><ScanSearch className="h-6 w-6" /></div><div><h2 className="text-sm font-bold text-slate-800">جاهزية برنامج الإذاعة</h2><p className="mt-0.5 text-[11px] leading-5 text-slate-500">يمكن حفظ البرنامج كمسودة، ويلزم اكتمال العناصر قبل تصديره.</p></div></div>
                  <div className="rounded-lg bg-white px-4 py-2 text-center shadow-sm ring-1 ring-violet-100"><strong className="text-2xl font-black text-violet-700">{readiness.score}%</strong><span className="mr-1 text-[10px] text-slate-500">جاهزية</span></div>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {readiness.checks.map((check) => <div key={check.id} className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-2 ${check.complete ? "border-emerald-100 bg-emerald-50/70" : "border-amber-100 bg-amber-50/60"}`}>{check.complete ? <CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />}<span><span className="block text-[11px] font-semibold text-slate-700">{check.label}</span>{!check.complete && <span className="mt-0.5 block text-[10px] leading-4 text-slate-500">{check.recommendation}</span>}</span></div>)}
                </div>
              </section>

              {/* Program Info */}
              <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">عنوان الإذاعة</label>
                    <input type="text" value={title} onChange={(e) => setTitle(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">التاريخ</label>
                    <input type="text" value={date} onChange={(e) => setDate(e.target.value)} placeholder="مثال: الأحد 1446/5/15"
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">الموضوع</label>
                    <select value={radioTheme} onChange={(e) => setRadioTheme(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 bg-white">
                      {RADIO_THEMES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              {/* Segments */}
              <div className="space-y-3 mb-4">
                {segments.map((seg, index) => {
                  const segType = SEGMENT_TYPES.find((s) => s.id === seg.type);
                  const Icon = segType?.icon || Edit3;
                  const color = segType?.color || "#64748b";
                  return (
                    <div key={seg.id}
                      className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                      <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100" style={{ backgroundColor: color + "06" }}>
                        <div className="flex flex-col gap-0.5">
                          <button type="button" aria-label="تحريك الفقرة للأعلى" onClick={() => moveSegment(index, "up")} disabled={index === 0} className="text-gray-400 hover:text-gray-600 disabled:opacity-30"><ChevronUp className="w-3 h-3" /></button>
                          <button type="button" aria-label="تحريك الفقرة للأسفل" onClick={() => moveSegment(index, "down")} disabled={index === segments.length - 1} className="text-gray-400 hover:text-gray-600 disabled:opacity-30"><ChevronDown className="w-3 h-3" /></button>
                        </div>
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ backgroundColor: color + "15" }}>
                          <Icon className="w-4 h-4" style={{ color }} />
                        </div>
                        <span className="text-xs font-bold text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">{index + 1}</span>
                        <input type="text" value={seg.title} onChange={(e) => updateSegment(seg.id, "title", e.target.value)}
                          className="flex-1 bg-transparent text-sm font-bold text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" style={{ fontFamily: "'Tajawal', sans-serif" }} />
                        <input type="text" value={seg.presenter || ""} onChange={(e) => updateSegment(seg.id, "presenter", e.target.value)}
                          placeholder="اسم المقدم" className="w-32 bg-white/80 px-2 py-1 rounded-md text-xs border border-gray-200 focus:outline-none focus:ring-1 focus:ring-gray-300" />
                        <button onClick={() => removeSegment(seg.id)} className="text-gray-400 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4" /></button>
                      </div>
                      <div className="p-4">
                        <textarea value={seg.content} onChange={(e) => updateSegment(seg.id, "content", e.target.value)}
                          placeholder="اكتب محتوى الفقرة هنا أو استخدم التعبئة بالذكاء الاصطناعي..." rows={3}
                          className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-gray-200 resize-y"
                          style={{ fontFamily: `'${selectedFont}', sans-serif` }} />
                        {seg.content && (
                          <button onClick={() => copyToClipboard(seg.content)} className="mt-2 text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1">
                            <Copy className="w-3 h-3" /> نسخ المحتوى
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add segment */}
              <div className="bg-white rounded-xl border border-dashed border-gray-300 p-4">
                <p className="text-xs font-medium text-gray-500 mb-3">إضافة فقرة جديدة:</p>
                <div className="flex flex-wrap gap-2">
                  {SEGMENT_TYPES.map((segType) => {
                    const Icon = segType.icon;
                    return (
                      <button key={segType.id} onClick={() => addSegment(segType.id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 hover:border-gray-300 transition-colors"
                        style={{ color: segType.color }}>
                        <Icon className="w-3.5 h-3.5" /> {segType.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ═══ Preview View ═══ */}
          {view === "preview" && (
            <div key="preview"
              className={fullscreen ? "fixed inset-0 z-50 bg-gray-100 overflow-auto" : ""}>
              <div className={`bg-white border-b border-gray-200 ${fullscreen ? "sticky top-0 z-10 shadow-sm" : "rounded-t-xl border border-gray-200"}`}>
                <div className="flex items-center justify-between px-3 sm:px-4 py-2 sm:py-3 gap-2">
                  <div className="flex items-center gap-2 sm:gap-3">
                    <button type="button" aria-label="العودة للمحرر" onClick={() => { setView("editor"); setFullscreen(false); }} className="text-gray-400 hover:text-gray-600"><ArrowLeft className="w-5 h-5" /></button>
                    <Eye className="w-4 h-4 text-teal-500 hidden sm:block" />
                    <span className="text-xs sm:text-sm font-semibold text-gray-800" style={{ fontFamily: "'Tajawal', sans-serif" }}>معاينة الإذاعة</span>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <Button size="sm" onClick={handleExportPDF} disabled={exporting} className="gap-1 sm:gap-1.5 text-xs h-8 sm:h-9 bg-teal-600 hover:bg-teal-700 text-white">
                      {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
                      <span className="hidden sm:inline">{exporting ? 'جاري التصدير...' : 'تصدير PDF'}</span>
                      <span className="sm:hidden">PDF</span>
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="تبديل ملء الشاشة" onClick={() => setFullscreen(!fullscreen)} className="p-1.5 h-8 sm:h-9">
                      {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 pb-2 sm:pb-3 overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none' }}>
                  <div className="flex items-center gap-0.5 bg-white/90 backdrop-blur-sm border border-gray-200 rounded-lg shadow-sm px-1 py-0.5 shrink-0">
                    <button onClick={zoomOut} className="p-1.5 hover:bg-gray-100 rounded-md transition-colors active:scale-95" title="تصغير">
                      <ZoomOut className="w-3.5 h-3.5 text-gray-600" />
                    </button>
                    <div className="px-1.5 min-w-[2.5rem] text-center">
                      <span className="text-[10px] font-mono text-gray-700 font-medium">{zoomLevel}%</span>
                    </div>
                    <button onClick={zoomIn} className="p-1.5 hover:bg-gray-100 rounded-md transition-colors active:scale-95" title="تكبير">
                      <ZoomIn className="w-3.5 h-3.5 text-gray-600" />
                    </button>
                    <div className="w-px h-4 bg-gray-200 mx-0.5" />
                    <button onClick={resetZoom} className="p-1.5 hover:bg-gray-100 rounded-md transition-colors active:scale-95" title="إعادة الحجم الأصلي">
                      <RotateCcw className="w-3 h-3 text-gray-500" />
                    </button>
                  </div>
                  <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1 text-xs h-8 shrink-0">
                    <Printer className="w-3.5 h-3.5" /><span className="hidden sm:inline">طباعة</span>
                  </Button>
                </div>
              </div>
              {/* Preview Content - A4 مضغوط بـ transform: scale() */}
              <div ref={previewContainerRef} className={`bg-gray-200 overflow-auto ${fullscreen ? "h-[calc(100vh-52px)]" : "max-h-[75vh] rounded-b-xl border-x border-b border-gray-200"}`} style={{ padding: '8px 4px', minHeight: '200px' }}>
                <div style={{ width: `${wrapperWidth}px`, height: `${wrapperHeight}px`, margin: '0 auto', position: 'relative', overflow: 'hidden' }}>
                  <div style={{ width: `${A4_WIDTH_PX}px`, transformOrigin: 'top right', transform: `scale(${previewScale})`, transition: 'transform 0.15s ease-out' }}>
                    <div id="radio-preview-content" ref={previewPageRef} style={{ fontFamily: "'Cairo', sans-serif", direction: 'rtl', width: '210mm' }}>
                      <RadioPreview title={title} date={date} radioTheme={radioTheme} segments={segments} theme={selectedTheme} fontFamily={selectedFont} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      </main>
    </div>
  );
}

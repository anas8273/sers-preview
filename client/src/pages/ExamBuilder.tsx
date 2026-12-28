import { privateLocalStorage as localStorage } from "@/lib/private-browser-storage";
/**
 * منصة الاختبارات - SERS
 * إنشاء اختبارات متنوعة مع:
 * - توليد أسئلة بالذكاء الاصطناعي
 * - معاينة حية بتصميم احترافي
 * - تصدير PDF
 * - 6 ثيمات/قوالب مختلفة
 */
import { useState, useMemo, useCallback, useEffect } from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft, ClipboardCheck, Plus, Trash2, Save, Edit3,
  Search, ChevronDown, ChevronUp, Sparkles,
  CheckCircle2, XCircle, HelpCircle, Eye, Printer,
  FileDown, FileText, Maximize2, Minimize2, Loader2, ChevronLeft, ZoomIn, ZoomOut, RotateCcw, RefreshCw, Share2, Copy, Upload, AlertTriangle, ShieldCheck
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { aiFailureMessage } from "@/lib/ai-feedback";
import { useAuth } from "@/_core/hooks/useAuth";
import TemplateSelector, { THEMES, type ThemeConfig } from "@/components/TemplateSelector";
import { exportToPDF, printElement } from "@/lib/pdf-export";
import { usePreviewScale } from "@/hooks/usePreviewScale";
import {
  buildFourVersionsPrintHtml,
  generateFourAntiCheatExamVersions,
  type AntiCheatExamVersion,
} from "@shared/exam-anti-cheat";

const A4_WIDTH_PX = 793.7;

export const ARABIC_MCQ_LABELS = ["أ", "ب", "ج", "د", "هـ", "و"] as const;
export const EXAM_NAT_CAPACITY_PER_MINUTE = 100;
export const EXAM_NAT_INDICATOR_LABEL = "جاهزية معامل المدرسة (NAT): حتى 100/د تسليم متزامن";

export function getArabicMcqLabel(index: number): string {
  return ARABIC_MCQ_LABELS[index] ?? String(index + 1);
}

const ARABIC_NUMERAL_MAP: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٫": ".",
};

export function parseExamPoints(raw: string, fallback = 1): number {
  const normalized = raw
    .trim()
    .replace(/[٠-٩۰-۹٫]/g, ch => ARABIC_NUMERAL_MAP[ch] ?? ch)
    .replace(/,/g, ".");
  if (!normalized || !/^\d*\.?\d+$/.test(normalized)) return fallback;
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.round(parsed * 100) / 100;
}

export function formatExamPointsAr(points: number): string {
  const clean = Math.round(points * 100) / 100;
  if (clean === 1) return "درجة واحدة";
  if (clean === 2) return "درجتان";
  if (Number.isInteger(clean) && clean >= 3 && clean <= 10) return `${clean} درجات`;
  return `${clean} درجة`;
}

function DecimalPointsInput({
  value,
  ariaLabel,
  onCommit,
}: {
  value: number;
  ariaLabel: string;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(prev => {
      const parsed = parseExamPoints(prev, -1);
      return parsed === value ? prev : String(value);
    });
  }, [value]);

  return (
    <input
      type="number"
      step="0.25"
      min={0.25}
      inputMode="decimal"
      aria-label={ariaLabel}
      value={draft}
      onChange={e => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        if (nextRaw && !nextRaw.endsWith(".") && !nextRaw.endsWith("٫")) {
          const parsed = parseExamPoints(nextRaw, -1);
          if (parsed > 0 && parsed !== value) onCommit(parsed);
        }
      }}
      onBlur={() => {
        const nextPts = parseExamPoints(draft, value);
        setDraft(String(nextPts));
        if (nextPts !== value) onCommit(nextPts);
      }}
      className="w-16 px-1.5 py-0.5 rounded border border-gray-200 text-xs text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
    />
  );
}

// ═══════════════════════════════════════════════════════════════
// Types & Data
// ═══════════════════════════════════════════════════════════════

export type QuestionType = "multiple-choice" | "true-false" | "essay" | "fill-blank";

export interface Question {
  id: string;
  type: QuestionType;
  text: string;
  points: number;
  options?: string[];
  correctAnswer?: string;
  correctIndex?: number;
}

export interface ExamPointsSummary {
  totalPoints: number;
  objectivePoints: number;
  essayPoints: number;
  objectiveCount: number;
  essayCount: number;
}

export function calculateExamPointsSummary(
  questions: ReadonlyArray<Pick<Question, "type" | "points">>,
): ExamPointsSummary {
  let objectiveRaw = 0;
  let essayRaw = 0;
  let objectiveCount = 0;
  let essayCount = 0;
  for (const q of questions) {
    const pts = Number.isFinite(q.points) && q.points > 0 ? q.points : 0;
    if (q.type === "essay") {
      essayRaw += pts;
      essayCount++;
    } else {
      objectiveRaw += pts;
      objectiveCount++;
    }
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const objectivePoints = round2(objectiveRaw);
  const essayPoints = round2(essayRaw);
  return {
    totalPoints: round2(objectivePoints + essayPoints),
    objectivePoints,
    essayPoints,
    objectiveCount,
    essayCount,
  };
}

export interface IncompleteExamQuestionItem {
  index: number;
  questionNumber: number;
  id: string;
  type: QuestionType;
  reasons: string[];
  isObjectiveMissingKey: boolean;
}

export interface ExamReviewSummary {
  totalQuestions: number;
  unansweredCount: number;
  objectiveUnansweredCount: number;
  essayWithoutModelCount: number;
  incompleteItems: IncompleteExamQuestionItem[];
  hasWarnings: boolean;
}

/**
 * Audits all exam questions before export/print/online publish to flag empty questions,
 * missing objective answer keys, or essay questions without grading guidance.
 */
export function findIncompleteExamQuestions(
  questions: ReadonlyArray<Question>,
): ExamReviewSummary {
  const incompleteItems: IncompleteExamQuestionItem[] = [];
  let objectiveUnansweredCount = 0;
  let essayWithoutModelCount = 0;

  questions.forEach((q, index) => {
    const reasons: string[] = [];
    let isObjectiveMissingKey = false;

    if (!q.text || !q.text.trim()) {
      reasons.push("نص السؤال فارغ");
    }
    if (!Number.isFinite(q.points) || q.points <= 0) {
      reasons.push("درجة السؤال غير صالحة");
    }

    if (q.type === "multiple-choice") {
      const opts = Array.isArray(q.options) ? q.options : [];
      const filledCount = opts.filter(o => o && o.trim().length > 0).length;
      if (filledCount < 2) {
        reasons.push("يجب تعبئة خيارين على الأقل");
      }
      const idx = q.correctIndex;
      if (typeof idx !== "number" || idx < 0 || idx >= opts.length || !opts[idx]?.trim()) {
        reasons.push("الإجابة الصحيحة غير محددة أو فارغة");
        isObjectiveMissingKey = true;
      }
    } else if (q.type === "true-false") {
      if (q.correctAnswer !== "صح" && q.correctAnswer !== "خطأ") {
        reasons.push("لم تُحدد إجابة صح أو خطأ");
        isObjectiveMissingKey = true;
      }
    } else if (q.type === "fill-blank") {
      if (!q.correctAnswer || !q.correctAnswer.trim()) {
        reasons.push("الإجابة الصحيحة للفراغ غير محددة");
        isObjectiveMissingKey = true;
      }
    } else if (q.type === "essay") {
      if (!q.correctAnswer || !q.correctAnswer.trim()) {
        reasons.push("سؤال مقالي بدون نموذج إجابة إرشادي للتصحيح اليدوي");
        essayWithoutModelCount++;
      }
    }

    if (isObjectiveMissingKey) {
      objectiveUnansweredCount++;
    }

    if (reasons.length > 0) {
      incompleteItems.push({
        index,
        questionNumber: index + 1,
        id: q.id,
        type: q.type,
        reasons,
        isObjectiveMissingKey,
      });
    }
  });

  return {
    totalQuestions: questions.length,
    unansweredCount: incompleteItems.length,
    objectiveUnansweredCount,
    essayWithoutModelCount,
    incompleteItems,
    hasWarnings: incompleteItems.length > 0,
  };
}

interface SavedExam {
  id: string;
  title: string;
  subject: string;
  grade: string;
  semester: string;
  duration: string;
  themeId: string;
  fontFamily: string;
  questions: Question[];
  createdAt: number;
}

const QUESTION_TYPES: { id: QuestionType; label: string; icon: React.ComponentType<any>; color: string }[] = [
  { id: "multiple-choice", label: "اختيار من متعدد", icon: CheckCircle2, color: "#0d9488" },
  { id: "true-false", label: "صح / خطأ", icon: HelpCircle, color: "#7c3aed" },
  { id: "essay", label: "مقالي", icon: Edit3, color: "#ea580c" },
  { id: "fill-blank", label: "أكمل الفراغ", icon: Sparkles, color: "#2563eb" },
];

const STORAGE_KEY = "sers-exams";
function loadExams(): SavedExam[] { try { const s = localStorage.getItem(STORAGE_KEY); if (s) return JSON.parse(s); } catch {} return []; }
function saveExamsToStorage(exams: SavedExam[]) { return localStorage.setItemDurably(STORAGE_KEY, JSON.stringify(exams)); }
function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// ═══════════════════════════════════════════════════════════════
// Exam Preview Component
// ═══════════════════════════════════════════════════════════════

function ExamPreview({
  title, subject, grade, semester, duration, questions, theme, fontFamily, showAnswers,
}: {
  title: string; subject: string; grade: string; semester: string; duration: string;
  questions: Question[]; theme: ThemeConfig; fontFamily: string; showAnswers: boolean;
}) {
  const pointsSummary = calculateExamPointsSummary(questions);
  const today = new Date().toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" });

  return (
    <div style={{ width: "210mm", minHeight: "297mm", fontFamily: `'${fontFamily}', sans-serif`, direction: "rtl", background: "#fff" }}>
      {/* Header */}
      <div data-pdf-header style={{
        background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`,
        color: theme.headerText, padding: "24px 32px",
      }}>
        <div style={{ textAlign: "center", marginBottom: "12px" }}>
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: "12px", marginBottom: "6px" }}>
            <div style={{ width: "40px", height: "2px", backgroundColor: "rgba(255,255,255,0.3)" }} />
            <span style={{ fontSize: "11px", opacity: 0.7, letterSpacing: "2px" }}>بسم الله الرحمن الرحيم</span>
            <div style={{ width: "40px", height: "2px", backgroundColor: "rgba(255,255,255,0.3)" }} />
          </div>
          <h1 style={{ fontSize: "22px", fontWeight: "800", margin: "6px 0", fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>
            {title || `اختبار ${subject || "..."}`}
          </h1>
          <p style={{ fontSize: "10px", opacity: 0.7 }}>نظام السجلات التعليمية الذكي - SERS</p>
        </div>

        {/* Exam info grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", fontSize: "11px" }}>
          <div style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "8px", padding: "8px 12px" }}>
            <span style={{ opacity: 0.7 }}>المادة: </span><strong>{subject || "---"}</strong>
          </div>
          <div style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "8px", padding: "8px 12px" }}>
            <span style={{ opacity: 0.7 }}>الصف: </span><strong>{grade || "---"}</strong>
          </div>
          <div style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: "8px", padding: "8px 12px" }}>
            <span style={{ opacity: 0.7 }}>الفصل: </span><strong>{semester}</strong>
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginTop: "8px", fontSize: "11px", opacity: 0.85 }}>
          <span>المدة: {duration || "---"}</span>
          <span>
            الدرجة الكلية: {pointsSummary.totalPoints}
            {pointsSummary.essayCount > 0 ? ` (موضوعي: ${pointsSummary.objectivePoints} · مقالي: ${pointsSummary.essayPoints})` : ""}
          </span>
          <span>عدد الأسئلة: {questions.length}</span>
        </div>
      </div>

      {/* Student Info */}
      <div style={{ padding: "16px 32px", borderBottom: `2px solid ${theme.borderColor}`, display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px", fontSize: "12px" }}>
        <div>اسم الطالب: ............................................</div>
        <div>رقم الجلوس: ............................................</div>
        <div>التاريخ: {today}</div>
      </div>

      {/* Questions */}
      <div style={{ padding: "20px 32px" }}>
        {questions.map((q, idx) => {
          return (
            <div key={q.id} style={{ marginBottom: "20px", pageBreakInside: "avoid" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: "8px", marginBottom: "8px" }}>
                <span data-pdf-accent style={{
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  width: "26px", height: "26px", borderRadius: "50%",
                  backgroundColor: theme.primaryColor, color: "#fff",
                  fontSize: "11px", fontWeight: "700", flexShrink: 0,
                }}>
                  {idx + 1}
                </span>
                <p style={{ fontSize: "13px", fontWeight: "600", color: "#1f2937", margin: 0, flex: 1, lineHeight: "1.8" }}>
                  {q.text || "..."}
                </p>
                <span style={{ fontSize: "10px", color: "#9ca3af", whiteSpace: "nowrap" }}>({formatExamPointsAr(q.points)})</span>
              </div>

              {q.type === "multiple-choice" && q.options && (
                <div style={{ paddingRight: "34px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                  {q.options.map((opt, i) => (
                    <div key={i} style={{
                      display: "flex", alignItems: "center", gap: "6px", padding: "6px 10px",
                      borderRadius: "6px", fontSize: "12px",
                      backgroundColor: showAnswers && q.correctIndex === i ? "#dcfce7" : "#f9fafb",
                      border: showAnswers && q.correctIndex === i ? "1px solid #86efac" : "1px solid #e5e7eb",
                    }}>
                      <span style={{ width: "20px", height: "20px", borderRadius: "50%", border: "1.5px solid #d1d5db", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "10px", fontWeight: "700", color: "#4b5563", flexShrink: 0 }}>
                        {getArabicMcqLabel(i)}
                      </span>
                      <span>{opt || "..."}</span>
                    </div>
                  ))}
                </div>
              )}

              {q.type === "true-false" && (
                <div style={{ paddingRight: "34px", display: "flex", gap: "12px" }}>
                  {["صح", "خطأ"].map((opt) => (
                    <div key={opt} style={{
                      display: "flex", alignItems: "center", gap: "6px", padding: "6px 16px",
                      borderRadius: "6px", fontSize: "12px",
                      backgroundColor: showAnswers && q.correctAnswer === opt ? (opt === "صح" ? "#dcfce7" : "#fee2e2") : "#f9fafb",
                      border: showAnswers && q.correctAnswer === opt ? (opt === "صح" ? "1px solid #86efac" : "1px solid #fca5a5") : "1px solid #e5e7eb",
                    }}>
                      <span style={{ width: "14px", height: "14px", borderRadius: "50%", border: "1.5px solid #d1d5db" }} />
                      <span>{opt}</span>
                    </div>
                  ))}
                </div>
              )}

              {q.type === "essay" && (
                <div style={{ paddingRight: "34px" }}>
                  {showAnswers && q.correctAnswer ? (
                    <div style={{ padding: "8px 12px", borderRadius: "6px", backgroundColor: "#f0fdf4", border: "1px solid #bbf7d0", fontSize: "12px", color: "#166534", lineHeight: "1.8" }}>
                      <strong>نموذج الإجابة (تصحيح يدوي):</strong> {q.correctAnswer}
                    </div>
                  ) : (
                    <div style={{ borderBottom: "1px dashed #d1d5db", height: "60px" }} />
                  )}
                </div>
              )}

              {q.type === "fill-blank" && (
                <div style={{ paddingRight: "34px" }}>
                  {showAnswers && q.correctAnswer ? (
                    <span style={{ padding: "4px 12px", borderRadius: "4px", backgroundColor: "#dcfce7", color: "#166534", fontSize: "12px", fontWeight: "600" }}>
                      {q.correctAnswer}
                    </span>
                  ) : (
                    <span style={{ borderBottom: "2px dashed #d1d5db", display: "inline-block", width: "150px", height: "20px" }} />
                  )}
                </div>
              )}
            </div>
          );
        })}

        {questions.length === 0 && (
          <div style={{ textAlign: "center", padding: "60px 0", color: "#9ca3af" }}>
            <p style={{ fontSize: "14px" }}>لم يتم إضافة أسئلة بعد</p>
          </div>
        )}
      </div>

      {/* Footer */}
      <div style={{ borderTop: `2px solid ${theme.borderColor}`, padding: "12px 32px", display: "flex", justifyContent: "space-between", fontSize: "10px", color: "#9ca3af" }}>
        <span>تم إنشاؤه بواسطة منصة SERS</span>
        <span>انتهت الأسئلة - مع تمنياتنا لكم بالتوفيق والنجاح</span>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// Main Component
// ═══════════════════════════════════════════════════════════════

export default function ExamBuilder() {
  const [, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const [view, setView] = useState<"list" | "editor" | "preview">("list");
  const [exams, setExams] = useState<SavedExam[]>(loadExams);
  const [currentExam, setCurrentExam] = useState<SavedExam | null>(null);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState("");
  const [semester, setSemester] = useState("الأول");
  const [duration, setDuration] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTheme, setSelectedTheme] = useState<ThemeConfig>(THEMES[0]);
  const [selectedFont, setSelectedFont] = useState("Cairo");
  const [aiLoading, setAiLoading] = useState(false);
  const [sourceContent, setSourceContent] = useState("");
  const [sourceFileName, setSourceFileName] = useState("");
  const [exporting, setExporting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [antiCheatVersions, setAntiCheatVersions] = useState<AntiCheatExamVersion[] | null>(null);
  const [activeAntiCheatCode, setActiveAntiCheatCode] = useState<"أ" | "ب" | "ج" | "د">("أ");

  useEffect(() => {
    setAntiCheatVersions(null);
  }, [questions]);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharedExamId, setSharedExamId] = useState<number | null>(null);
  const [responseCursors, setResponseCursors] = useState<Array<string | undefined>>([undefined]);
  useEffect(() => setResponseCursors([undefined]), [sharedExamId]);

  const { containerRef: previewContainerRef, pageRef: previewPageRef, previewScale, wrapperWidth, wrapperHeight, zoomLevel, zoomIn, zoomOut, resetZoom } = usePreviewScale();

  const utils = trpc.useUtils();
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const activeOrgId = orgsQuery.data?.[0]?.id;
  const createExamSpecMut = trpc.domain.schoolModules.examSpec.create.useMutation();
  const [specPanelOpen, setSpecPanelOpen] = useState(false);
  const [specMaxScore, setSpecMaxScore] = useState(20);
  const [specSkill1Name, setSpecSkill1Name] = useState("الفهم القرائي");
  const [specSkill1Weight, setSpecSkill1Weight] = useState(50);
  const [specSkill2Name, setSpecSkill2Name] = useState("التحليل والاستنتاج");
  const [specSkill2Weight, setSpecSkill2Weight] = useState(50);
  const [specAnswerKeyInput, setSpecAnswerKeyInput] = useState("1:أ، 2:ب");
  const [createdExamSpec, setCreatedExamSpec] = useState<any>(null);
  const [revealedAnswerKey, setRevealedAnswerKey] = useState<string | null>(null);

  const handleCreateExamSpec = async () => {
    if (!activeOrgId) {
      toast.error("تحتاج إلى عضوية مدرسة لإنشاء جدول مواصفات في النواة");
      return;
    }
    setRevealedAnswerKey(null);
    try {
      const totalWeight = specSkill1Weight + specSkill2Weight;
      const res = await createExamSpecMut.mutateAsync({
        organizationId: activeOrgId,
        title: title.trim() || `جدول مواصفات ${subject || "المادة"}`,
        subject: subject.trim() || "لغتي",
        grade: grade.trim() || "السادس الابتدائي",
        semester,
        maxScore: specMaxScore,
        totalWeightPercent: totalWeight,
        skills: [
          { name: specSkill1Name, weightPercent: specSkill1Weight },
          { name: specSkill2Name, weightPercent: specSkill2Weight },
        ],
        questions:
          questions.length > 0
            ? questions.map(q => ({ text: q.text || "سؤال", points: q.points }))
            : [
                { text: "السؤال الأول", points: specMaxScore / 2 },
                { text: "السؤال الثاني", points: specMaxScore / 2 },
              ],
        answerKey: specAnswerKeyInput,
      });
      setCreatedExamSpec(res);
      toast.success("تم إنشاء جدول المواصفات وورقة الاختبار وعزل مفتاح التصحيح");
    } catch (e: any) {
      toast.error(e?.message || "تعذر إنشاء جدول المواصفات");
    }
  };

  const handleRevealSpecAnswerKey = async () => {
    if (!createdExamSpec?.id) return;
    try {
      const res = await utils.domain.schoolModules.examSpec.getAnswerKey.fetch({
        id: createdExamSpec.id,
      });
      setRevealedAnswerKey(
        typeof res.answerKey === "string" ? res.answerKey : JSON.stringify(res.answerKey),
      );
    } catch (e: any) {
      toast.error(e?.message || "غير مخول لعرض مفتاح التصحيح");
    }
  };

  const generateExamMutation = trpc.genAI.generateExamQuestions.useMutation();
  const createOnlineExam = (trpc as any).onlineExam.create.useMutation();
  const onlineResponses = (trpc as any).onlineExam.responses.useQuery(
    { id: sharedExamId ?? 0, limit: 20, cursor: responseCursors[responseCursors.length - 1] },
    { enabled: isAuthenticated && !!sharedExamId, staleTime: 15_000 }
  );
  const responsePage = onlineResponses.data as { items: Array<{ id: number; studentName: string; studentId: string | null; autoScore: number; autoMaxScore: number; submittedAt: string | Date }>; nextCursor: string | null } | undefined;
  const responseRows = responsePage?.items ?? [];
  const pointsSummary = useMemo(() => calculateExamPointsSummary(questions), [questions]);
  const totalPoints = pointsSummary.totalPoints;
  const examReview = useMemo(() => findIncompleteExamQuestions(questions), [questions]);
  const [pendingReviewAction, setPendingReviewAction] = useState<"export" | "print" | "share" | null>(null);

  const handleGenerateFourVersions = useCallback(() => {
    if (questions.length < 2) {
      toast.error("أضف سؤالين على الأقل لتوليد 4 نماذج اختبار متكافئة مانعة للغش");
      return;
    }
    const versions = generateFourAntiCheatExamVersions(questions, Date.now() % 1_000_000);
    setAntiCheatVersions(versions);
    setActiveAntiCheatCode("أ");
    toast.success("تم توليد 4 نماذج اختبار متكافئة مانعة للغش (أ / ب / ج / د) مع مفتاح إجابة مستقل لكل نموذج");
  }, [questions]);

  const handlePrintFourVersions = useCallback(() => {
    if (!antiCheatVersions?.length) return;
    const html = buildFourVersionsPrintHtml(
      { title, subject, grade, semester, duration },
      antiCheatVersions,
    );
    const win = window.open("", "_blank");
    if (!win) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لطباعة النماذج الأربعة");
      return;
    }
    win.opener = null;
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => {
      try { win.print(); } catch {}
    }, 300);
  }, [antiCheatVersions, title, subject, grade, semester, duration]);

  const startNew = useCallback(() => {
    setTitle(""); setSubject(""); setGrade(""); setSemester("الأول"); setDuration("");
    setQuestions([]); setCurrentExam(null); setAntiCheatVersions(null); setView("editor");
  }, []);

  const editExam = useCallback((exam: SavedExam) => {
    setTitle(exam.title); setSubject(exam.subject); setGrade(exam.grade);
    setSemester(exam.semester); setDuration(exam.duration); setQuestions(exam.questions);
    setCurrentExam(exam); setAntiCheatVersions(null);
    const t = THEMES.find((th) => th.id === exam.themeId);
    if (t) setSelectedTheme(t);
    if (exam.fontFamily) setSelectedFont(exam.fontFamily);
    setView("editor");
  }, []);

  const addQuestion = useCallback((type: QuestionType) => {
    const q: Question = { id: genId(), type, text: "", points: 1 };
    if (type === "multiple-choice") { q.options = ["", "", "", ""]; q.correctIndex = 0; }
    if (type === "true-false") { q.correctAnswer = "صح"; }
    setQuestions((prev) => [...prev, q]);
  }, []);

  const updateQuestion = useCallback((id: string, field: string, value: any) => {
    setQuestions((prev) => prev.map((q) => q.id === id ? { ...q, [field]: value } : q));
  }, []);

  const updateOption = useCallback((qId: string, index: number, value: string) => {
    setQuestions((prev) => prev.map((q) => {
      if (q.id !== qId || !q.options) return q;
      const opts = [...q.options]; opts[index] = value;
      return { ...q, options: opts };
    }));
  }, []);

  const removeQuestion = useCallback((id: string) => { setQuestions((prev) => prev.filter((q) => q.id !== id)); }, []);

  const moveQuestion = useCallback((index: number, dir: "up" | "down") => {
    setQuestions((prev) => {
      const arr = [...prev]; const target = dir === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= arr.length) return prev;
      [arr[index], arr[target]] = [arr[target], arr[index]]; return arr;
    });
  }, []);

  const handleSave = useCallback(async () => {
    const now = Date.now();
    try {
    const examTitle = title || `اختبار ${subject}`;
    if (currentExam) {
      const updated = exams.map((e) => e.id === currentExam.id ? { ...e, title: examTitle, subject, grade, semester, duration, themeId: selectedTheme.id, fontFamily: selectedFont, questions, createdAt: now } : e);
      await saveExamsToStorage(updated); setExams(updated);
      setCurrentExam({ ...currentExam, title: examTitle, subject, grade, semester, duration, themeId: selectedTheme.id, fontFamily: selectedFont, questions, createdAt: now });
      toast.success("تم تحديث الاختبار بنجاح");
    } else {
      const newExam: SavedExam = { id: genId(), title: examTitle, subject, grade, semester, duration, themeId: selectedTheme.id, fontFamily: selectedFont, questions, createdAt: now };
      const updated = [newExam, ...exams]; await saveExamsToStorage(updated); setExams(updated);
      setCurrentExam(newExam); toast.success("تم حفظ الاختبار بنجاح");
    }
    } catch { toast.error("تعذر الحفظ على الجهاز. أبق الصفحة مفتوحة وأعد المحاولة."); }
  }, [currentExam, exams, title, subject, grade, semester, duration, selectedTheme, selectedFont, questions]);

  const handleDelete = useCallback(async (id: string) => {
    try {
    const updated = exams.filter((e) => e.id !== id); await saveExamsToStorage(updated); setExams(updated); toast.success("تم حذف الاختبار");
    } catch { toast.error("تعذر حفظ الحذف على الجهاز."); }
  }, [exams]);

  const handleAIGenerate = useCallback(async () => {
    if (!subject || !grade) { toast.error("أدخل المادة والصف أولاً"); return; }
    setAiLoading(true);
    try {
      const result = await generateExamMutation.mutateAsync({
        subject, grade,
        topic: sourceContent || title || undefined,
        questionTypes: ["multiple-choice", "true-false", "essay"],
        count: 10,
        difficulty: "متوسط",
      });
      if (result.success && result.questions) {
        const newQuestions: Question[] = result.questions.map((q: any) => {
          const mapped: Question = { id: genId(), type: q.type || "essay", text: q.text || "", points: q.points || 1 };
          if (q.type === "multiple-choice" && q.options) { mapped.options = q.options; mapped.correctIndex = q.correctIndex ?? 0; }
          if (q.type === "true-false") { mapped.correctAnswer = q.correctAnswer || "صح"; }
          if (q.type === "essay" || q.type === "fill-blank") { mapped.correctAnswer = q.correctAnswer || ""; }
          return mapped;
        });
        setQuestions((prev) => [...prev, ...newQuestions]);
        toast.success(`تم توليد ${newQuestions.length} سؤال بالذكاء الاصطناعي`);
      }
    } catch (error) { toast.error(aiFailureMessage(error)); }
    finally { setAiLoading(false); }
  }, [subject, grade, title, sourceContent, generateExamMutation]);

  const handleSourceFileUpload = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const acceptedExtensions = ["txt", "md", "csv", "json"];
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (!extension || !acceptedExtensions.includes(extension)) {
      toast.error("ارفع ملفاً نصياً بصيغة TXT أو MD أو CSV أو JSON.");
      return;
    }
    if (file.size > 750 * 1024) {
      toast.error("الملف كبير. استخدم ملفاً نصياً لا يتجاوز 750 كيلوبايت.");
      return;
    }
    try {
      const content = (await file.text()).trim();
      if (!content) throw new Error("الملف لا يحتوي على نص قابل للاستخدام.");
      setSourceContent(content.slice(0, 16_000));
      setSourceFileName(file.name);
      toast.success("تم تحميل المصدر؛ سيُستخدم محتواه عند توليد الأسئلة.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر قراءة الملف.");
    }
  }, []);

  const executeExportPDF = useCallback(async () => {
    setExporting(true);
    try { await exportToPDF("exam-preview-content", `${title || "اختبار"}.pdf`); toast.success("تم تصدير PDF بنجاح"); }
    catch { toast.error("حدث خطأ أثناء التصدير"); }
    finally { setExporting(false); }
  }, [title]);

  const executePrint = useCallback(() => { try { printElement("exam-preview-content"); } catch { toast.error("حدث خطأ"); } }, []);

  const executeShareOnlineExam = useCallback(async () => {
    if (!isAuthenticated) {
      toast.error("سجّل الدخول أولاً لإنشاء رابط اختبار إلكتروني");
      return;
    }
    if (!subject.trim() || !grade.trim() || questions.length === 0) {
      toast.error("أدخل المادة والصف وأضف سؤالاً واحداً على الأقل قبل المشاركة");
      return;
    }
    try {
      const result = await createOnlineExam.mutateAsync({
        title: title.trim() || `اختبار ${subject.trim()}`,
        subject: subject.trim(),
        grade: grade.trim(),
        semester,
        duration: duration.trim(),
        themeId: selectedTheme.id,
        fontFamily: selectedFont,
        questions: questions as any,
      });
      const url = `${window.location.origin}/exam/${result.token}`;
      setShareUrl(url);
      setSharedExamId(result.id);
      await navigator.clipboard.writeText(url);
      toast.success("تم إنشاء ونسخ رابط الاختبار الإلكتروني");
    } catch (error: any) {
      toast.error(error?.message || "تعذر إنشاء رابط الاختبار");
    }
  }, [isAuthenticated, subject, grade, questions, createOnlineExam, title, semester, duration, selectedTheme.id, selectedFont]);

  const handleExportPDF = useCallback(() => {
    if (examReview.hasWarnings) {
      setPendingReviewAction("export");
      return;
    }
    void executeExportPDF();
  }, [examReview.hasWarnings, executeExportPDF]);

  const handlePrint = useCallback(() => {
    if (examReview.hasWarnings) {
      setPendingReviewAction("print");
      return;
    }
    executePrint();
  }, [examReview.hasWarnings, executePrint]);

  const handleShareOnlineExam = useCallback(() => {
    if (examReview.hasWarnings) {
      setPendingReviewAction("share");
      return;
    }
    void executeShareOnlineExam();
  }, [examReview.hasWarnings, executeShareOnlineExam]);

  const confirmPendingReviewAction = useCallback(() => {
    const action = pendingReviewAction;
    setPendingReviewAction(null);
    if (action === "export") void executeExportPDF();
    else if (action === "print") executePrint();
    else if (action === "share") void executeShareOnlineExam();
  }, [pendingReviewAction, executeExportPDF, executePrint, executeShareOnlineExam]);

  const filteredExams = useMemo(() => {
    if (!searchQuery.trim()) return exams;
    const q = searchQuery.toLowerCase();
    return exams.filter((e) => e.title.includes(q) || e.subject.includes(q));
  }, [exams, searchQuery]);

  return (
    <div className="min-h-screen pb-20 lg:pb-0 bg-[#F8FAFC]" dir="rtl">
      {/* Header */}
      <div className="w-full bg-gradient-to-l from-teal-700 via-teal-600 to-emerald-500">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
          <button type="button" onClick={() => navigate("/")} className="flex items-center gap-2 text-white/70 hover:text-white mb-3 transition-colors">
            <ChevronLeft className="w-4 h-4" /><span className="text-sm">العودة للرئيسية</span>
          </button>
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/15 backdrop-blur-sm flex items-center justify-center">
              <ClipboardCheck className="w-7 h-7 text-white" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black text-white" style={{ fontFamily: "'Tajawal', sans-serif" }}>منصة الاختبارات</h1>
              <p className="text-white/80 text-sm mt-1">إنشاء اختبارات متنوعة مع دعم الذكاء الاصطناعي</p>
            </div>
          </div>
        </div>
      </div>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <>
          {/* ═══ List View ═══ */}
          {view === "list" && (
            <div key="list">
              <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
                <h2 className="text-lg font-bold text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>الاختبارات</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-48">
                    <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input type="text" placeholder="بحث..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pr-10 pl-3 py-2 rounded-lg bg-white border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <Button onClick={() => setSpecPanelOpen(v => !v)} variant="outline" className="gap-1 border-teal-300 text-teal-800">
                    جدول المواصفات (100%)
                  </Button>
                  <Button onClick={startNew} className="gap-1 bg-teal-600 hover:bg-teal-700 text-white">
                    <Plus className="w-4 h-4" /> اختبار جديد
                  </Button>
                </div>
              </div>

              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                وفق دليل الاختبارات 2025م (الفصل الثالث): تُفصل ورقة الطالب عن مفتاح التصحيح ويُمنع التصحيح الآلي الرسمي عبر الهاتف.
              </div>

              {specPanelOpen && (
                <div className="mb-5 rounded-xl border border-teal-200 bg-white p-4 shadow-sm space-y-3">
                  <h3 className="text-sm font-bold text-teal-900">جدول المواصفات المعياري (EXAM-SPEC)</h3>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="text-xs font-medium text-slate-700">
                      الدرجة الكلية
                      <input
                        type="number"
                        min={1}
                        value={specMaxScore}
                        onChange={e => setSpecMaxScore(Number(e.target.value) || 20)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-700">
                      وزن المهارة 1 ({specSkill1Name}) %
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={specSkill1Weight}
                        onChange={e => setSpecSkill1Weight(Number(e.target.value) || 0)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-700">
                      وزن المهارة 2 ({specSkill2Name}) %
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={specSkill2Weight}
                        onChange={e => setSpecSkill2Weight(Number(e.target.value) || 0)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                      />
                    </label>
                  </div>
                  <label className="block text-xs font-medium text-slate-700">
                    مفتاح الإجابة (يُحفظ معزولاً عن ورقة الاختبار)
                    <input
                      value={specAnswerKeyInput}
                      onChange={e => setSpecAnswerKeyInput(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => void handleCreateExamSpec()} className="bg-teal-700 text-white">
                      حفظ جدول المواصفات (المجموع: {specSkill1Weight + specSkill2Weight}%)
                    </Button>
                    {createdExamSpec && (
                      <Button size="sm" variant="outline" onClick={() => void handleRevealSpecAnswerKey()}>
                        عرض مفتاح الإجابة (للمخولين)
                      </Button>
                    )}
                  </div>
                  {createdExamSpec && (
                    <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-800">
                      {createdExamSpec.examPaper}
                    </pre>
                  )}
                  {revealedAnswerKey && (
                    <p className="rounded-lg bg-emerald-50 p-2 text-xs font-bold text-emerald-900">
                      مفتاح التصحيح: {revealedAnswerKey}
                    </p>
                  )}
                </div>
              )}
              {filteredExams.length === 0 ? (
                <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
                  <ClipboardCheck className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500 font-medium">لا توجد اختبارات محفوظة</p>
                  <Button onClick={startNew} variant="outline" size="sm" className="mt-3 gap-1"><Plus className="w-4 h-4" /> إنشاء اختبار جديد</Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredExams.map((exam) => (
                    <div key={exam.id} className="bg-white rounded-xl border border-gray-100 p-5 group">
                      <div className="flex items-start justify-between mb-2">
                        <div>
                          <h3 className="font-bold text-gray-800 text-sm">{exam.title}</h3>
                          <p className="text-xs text-gray-400 mt-1">{exam.subject} · {exam.grade} · {exam.questions.length} سؤال · {new Date(exam.createdAt).toLocaleDateString("ar-SA")}</p>
                        </div>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button type="button" aria-label="تعديل الاختبار" onClick={() => editExam(exam)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"><Edit3 className="w-4 h-4" /></button>
                          <button type="button" aria-label="حذف الاختبار" onClick={() => handleDelete(exam.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-400"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {QUESTION_TYPES.map((qt) => {
                          const count = exam.questions.filter((q) => q.type === qt.id).length;
                          if (count === 0) return null;
                          return <span key={qt.id} className="px-2 py-0.5 rounded-full text-[10px] font-medium" style={{ backgroundColor: qt.color + "12", color: qt.color }}>{qt.label}: {count}</span>;
                        })}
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
                  <span className="text-xs text-gray-700 bg-gray-100 px-2.5 py-1 rounded-full font-semibold">
                    {questions.length} سؤال · {formatExamPointsAr(totalPoints)}
                    {pointsSummary.essayCount > 0 && ` (موضوعي: ${pointsSummary.objectivePoints} · مقالي: ${pointsSummary.essayPoints})`}
                  </span>
                  <span
                    data-testid="exam-nat-indicator"
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800"
                    title="يدعم خادم الاختبار الإلكتروني استقبال ما يصل إلى 100 تسليم متزامن في الدقيقة من نفس عنوان معمل المدرسة خلف NAT دون حظر"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    {EXAM_NAT_INDICATOR_LABEL}
                  </span>
                  <Button onClick={handleAIGenerate} variant="outline" size="sm" disabled={aiLoading}
                    className="gap-1.5 border-purple-200 text-purple-600 hover:bg-purple-50">
                    {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    {aiLoading ? "جاري التوليد..." : "توليد أسئلة AI"}
                  </Button>
                  <Button onClick={handleSave} variant="outline" size="sm" className="gap-1"><Save className="w-4 h-4" /> حفظ</Button>
                  <Button onClick={() => setView("preview")} size="sm" className="gap-1 bg-teal-600 hover:bg-teal-700 text-white">
                    <Eye className="w-4 h-4" /> معاينة وتصدير
                  </Button>
                </div>
              </div>

              {examReview.hasWarnings && questions.length > 0 && (
                <div
                  role="alert"
                  data-testid="exam-unanswered-warning"
                  className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">
                        تنبيه مراجعة قبل التصدير أو النشر: يوجد {examReview.unansweredCount} سؤال يحتاج استكمالًا ({examReview.incompleteItems.map(item => `س${item.questionNumber}`).join("، ")}).
                      </p>
                      <ul className="mt-1.5 list-disc pr-4 space-y-0.5 text-[11px] text-amber-900">
                        {examReview.incompleteItems.slice(0, 5).map(item => (
                          <li key={item.id}>
                            <strong>س{item.questionNumber}:</strong> {item.reasons.join(" · ")}
                          </li>
                        ))}
                        {examReview.incompleteItems.length > 5 && (
                          <li>و{examReview.incompleteItems.length - 5} أسئلة أخرى بحاجة للمراجعة.</li>
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Theme Selector */}
              <div className="mb-4">
                <TemplateSelector selectedTheme={selectedTheme} onThemeChange={setSelectedTheme} selectedFont={selectedFont} onFontChange={setSelectedFont} compact />
              </div>

              <section className="mb-4 rounded-xl border border-violet-100 bg-gradient-to-l from-violet-50 to-white p-3" aria-label="مصدر توليد أسئلة الذكاء الاصطناعي">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="grid h-9 w-9 place-items-center rounded-lg bg-violet-100 text-violet-700"><FileText className="h-4 w-4" /></div>
                    <div><h3 className="text-xs font-bold text-slate-800">إنشاء اختبار من ملف</h3><p className="text-[10px] leading-4 text-slate-500">ارفع محتوى الدرس النصي ثم استخدم زر «توليد أسئلة AI».</p></div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-200 bg-white px-3 py-1.5 text-xs font-bold text-violet-700 transition-colors hover:bg-violet-50">
                      <input type="file" accept=".txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json" className="sr-only" onChange={handleSourceFileUpload} />
                      <Upload className="h-3.5 w-3.5" />رفع ملف نصي
                    </label>
                    {sourceFileName && <button type="button" onClick={() => { setSourceContent(""); setSourceFileName(""); }} className="rounded-lg px-2 py-1.5 text-[11px] font-medium text-slate-500 hover:bg-white hover:text-red-600">إزالة</button>}
                  </div>
                </div>
                {sourceFileName && <p className="mt-2 rounded-md border border-violet-100 bg-white px-2.5 py-1.5 text-[11px] text-violet-800">المصدر الجاهز: <strong>{sourceFileName}</strong> <span className="text-violet-500">({sourceContent.length.toLocaleString("ar-SA")} حرف)</span></p>}
              </section>

              {/* Exam info */}
              <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">عنوان الاختبار</label>
                    <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="اختبار نهائي..."
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">المادة</label>
                    <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="الرياضيات"
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">الصف</label>
                    <input type="text" value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="ثالث متوسط"
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">الفصل الدراسي</label>
                    <select value={semester} onChange={(e) => setSemester(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 bg-white">
                      <option value="الأول">الأول</option><option value="الثاني">الثاني</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">مدة الاختبار</label>
                    <input type="text" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="ساعة ونصف"
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                  </div>
                </div>
              </div>

              {/* Questions */}
              <div className="space-y-3 mb-4">
                {questions.map((q, index) => {
                  const qType = QUESTION_TYPES.find((t) => t.id === q.type);
                  const Icon = qType?.icon || HelpCircle;
                  const color = qType?.color || "#64748b";
                  const questionWarning = examReview.incompleteItems.find(item => item.id === q.id);
                  return (
                    <div key={q.id} className={`bg-white rounded-xl border overflow-hidden ${questionWarning ? "border-amber-300" : "border-gray-200"}`}>
                      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 border-b border-gray-100" style={{ backgroundColor: color + "06" }}>
                        <div className="flex flex-col gap-0.5">
                          <button type="button" aria-label="تحريك السؤال للأعلى" onClick={() => moveQuestion(index, "up")} disabled={index === 0} className="text-gray-400 hover:text-gray-600 disabled:opacity-30"><ChevronUp className="w-3 h-3" /></button>
                          <button type="button" aria-label="تحريك السؤال للأسفل" onClick={() => moveQuestion(index, "down")} disabled={index === questions.length - 1} className="text-gray-400 hover:text-gray-600 disabled:opacity-30"><ChevronDown className="w-3 h-3" /></button>
                        </div>
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ backgroundColor: color + "15" }}>
                          <Icon className="w-4 h-4" style={{ color }} />
                        </div>
                        <span className="text-xs font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">س{index + 1}</span>
                        <span className="text-xs font-medium" style={{ color }}>{qType?.label}</span>
                        {q.type === "essay" && (
                          <span className="rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                            تصحيح يدوي
                          </span>
                        )}
                        <div className="flex-1" />
                        <div className="flex items-center gap-1">
                          <DecimalPointsInput
                            value={q.points}
                            ariaLabel={`درجة السؤال ${index + 1}`}
                            onCommit={(nextPts) => updateQuestion(q.id, "points", nextPts)}
                          />
                          <span className="text-[10px] text-gray-500">درجة</span>
                        </div>
                        <button type="button" aria-label="حذف السؤال" onClick={() => removeQuestion(q.id)} className="text-gray-400 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
                      </div>
                      <div className="p-4">
                        <textarea value={q.text} onChange={(e) => updateQuestion(q.id, "text", e.target.value)} placeholder="اكتب نص السؤال هنا..."
                          rows={2} className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-gray-200 resize-y mb-3"
                          style={{ fontFamily: `'${selectedFont}', sans-serif` }} />

                        {q.type === "multiple-choice" && q.options && (
                          <div className="space-y-2">
                            {q.options.map((opt, i) => (
                              <div key={i} className="flex items-center gap-2">
                                <button
                                  type="button"
                                  aria-label={`تحديد الخيار ${getArabicMcqLabel(i)} كإجابة صحيحة`}
                                  onClick={() => updateQuestion(q.id, "correctIndex", i)}
                                  className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${q.correctIndex === i ? "border-green-500 bg-green-500 text-white" : "border-gray-300 text-transparent"}`}
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                </button>
                                <span className="text-xs font-bold text-slate-600 w-5 text-center">{getArabicMcqLabel(i)}</span>
                                <input type="text" value={opt} onChange={(e) => updateOption(q.id, i, e.target.value)} placeholder={`الخيار (${getArabicMcqLabel(i)})`}
                                  className="flex-1 px-2 py-1.5 rounded-md border border-gray-200 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" />
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === "true-false" && (
                          <div className="flex gap-3">
                            {["صح", "خطأ"].map((opt) => (
                              <button key={opt} type="button" onClick={() => updateQuestion(q.id, "correctAnswer", opt)}
                                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                                  q.correctAnswer === opt
                                    ? opt === "صح" ? "bg-green-100 text-green-700 border border-green-300" : "bg-red-100 text-red-700 border border-red-300"
                                    : "bg-gray-50 text-gray-500 border border-gray-200"
                                }`}>
                                {opt === "صح" ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {opt}
                              </button>
                            ))}
                          </div>
                        )}

                        {q.type === "fill-blank" && (
                          <div>
                            <label className="block text-[10px] text-gray-500 mb-1">الإجابة الصحيحة:</label>
                            <input type="text" value={q.correctAnswer || ""} onChange={(e) => updateQuestion(q.id, "correctAnswer", e.target.value)} placeholder="الإجابة..."
                              className="w-full px-2 py-1.5 rounded-md border border-gray-200 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500" />
                          </div>
                        )}

                        {q.type === "essay" && (
                          <div>
                            <label className="block text-[10px] text-gray-500 mb-1">نموذج الإجابة ومعيار التصحيح اليدوي (مُوصى به قبل التصدير):</label>
                            <textarea value={q.correctAnswer || ""} onChange={(e) => updateQuestion(q.id, "correctAnswer", e.target.value)} placeholder="اكتب عناصر الإجابة النموذجية وتوزيع الدرجة الجزئية (مثل: 0.5 للفكرة، 1 للتعليل)..."
                              rows={2} className="w-full px-2 py-1.5 rounded-md border border-gray-200 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 resize-y" />
                          </div>
                        )}

                        {questionWarning && (
                          <p className="mt-2.5 flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>{questionWarning.reasons.join(" · ")}</span>
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add question */}
              <div className="bg-white rounded-xl border border-dashed border-gray-300 p-4">
                <p className="text-xs font-medium text-gray-500 mb-3">إضافة سؤال جديد:</p>
                <div className="flex flex-wrap gap-2">
                  {QUESTION_TYPES.map((qt) => {
                    const Icon = qt.icon;
                    return (
                      <button key={qt.id} type="button" onClick={() => addQuestion(qt.id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 hover:border-gray-300 transition-colors"
                        style={{ color: qt.color }}>
                        <Icon className="w-3.5 h-3.5" /> {qt.label}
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
                <div className="flex items-center justify-between px-3 sm:px-4 py-2 sm:py-3 gap-2 flex-wrap">
                  <div className="flex items-center gap-2 sm:gap-3">
                    <button type="button" aria-label="العودة للمحرر" onClick={() => { setView("editor"); setFullscreen(false); }} className="text-gray-400 hover:text-gray-600"><ArrowLeft className="w-5 h-5" /></button>
                    <Eye className="w-4 h-4 text-teal-500 hidden sm:block" />
                    <span className="text-xs sm:text-sm font-semibold text-gray-800" style={{ fontFamily: "'Tajawal', sans-serif" }}>معاينة الاختبار</span>
                    <span className="hidden lg:inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                      <ShieldCheck className="h-3 w-3" /> {EXAM_NAT_INDICATOR_LABEL}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <Button size="sm" variant="outline" onClick={handleGenerateFourVersions} className="gap-1 text-xs h-8 sm:h-9 border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">4 نماذج مانعة للغش (أ/ب/ج/د)</span>
                      <span className="md:hidden">4 نماذج</span>
                    </Button>
                    <Button size="sm" variant="outline" onClick={handleShareOnlineExam} disabled={createOnlineExam.isPending} className="gap-1 text-xs h-8 sm:h-9 border-blue-200 text-blue-700 hover:bg-blue-50">
                      {createOnlineExam.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
                      <span className="hidden sm:inline">اختبار إلكتروني</span>
                    </Button>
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
                {examReview.hasWarnings && questions.length > 0 && (
                  <div role="alert" className="mx-3 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 sm:mx-4">
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                      يوجد {examReview.unansweredCount} سؤال يحتاج مراجعة قبل التصدير أو النشر ({examReview.incompleteItems.map(i => `س${i.questionNumber}`).join("، ")}).
                    </span>
                    <button
                      type="button"
                      onClick={() => { setView("editor"); setFullscreen(false); }}
                      className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                    >
                      العودة لمراجعة الأسئلة
                    </button>
                  </div>
                )}
                {antiCheatVersions && (
                  <div className="mx-3 mb-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 sm:mx-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-xs font-extrabold text-emerald-950">
                          النماذج الأربعة المتكافئة المانعة للغش (نموذج أ / ب / ج / د)
                        </p>
                        <p className="text-[11px] text-emerald-800">
                          تمت إعادة ترتيب الأسئلة وخيارات الاختيار من متعدد تلقائياً مع مفتاح إجابة مستقل لكل نموذج.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {antiCheatVersions.map(v => (
                          <button
                            key={v.code}
                            type="button"
                            onClick={() => setActiveAntiCheatCode(v.code)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                              activeAntiCheatCode === v.code
                                ? "bg-emerald-700 text-white"
                                : "border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100"
                            }`}
                          >
                            {v.label}
                          </button>
                        ))}
                        <Button size="sm" onClick={handlePrintFourVersions} className="h-7 gap-1 bg-teal-700 text-xs text-white hover:bg-teal-800">
                          <Printer className="h-3 w-3" />
                          طباعة النماذج الـ 4 + المفتاح
                        </Button>
                      </div>
                    </div>
                    {(() => {
                      const activeV = antiCheatVersions.find(v => v.code === activeAntiCheatCode) ?? antiCheatVersions[0];
                      return (
                        <div className="mt-2.5 overflow-x-auto rounded-lg border border-emerald-200 bg-white">
                          <table className="w-full text-right text-[11px]">
                            <thead className="bg-emerald-50 text-emerald-900">
                              <tr>
                                <th className="px-2.5 py-1.5">رقم السؤال في {activeV.label}</th>
                                <th className="px-2.5 py-1.5">مفتاح الإجابة الصحيحة</th>
                              </tr>
                            </thead>
                            <tbody>
                              {activeV.answerKey.map(entry => (
                                <tr key={entry.questionNumber} className="border-t border-emerald-50">
                                  <td className="px-2.5 py-1.5 font-bold">س{entry.questionNumber}</td>
                                  <td className="px-2.5 py-1.5 text-slate-800">{entry.correctDisplay}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </div>
                )}
                {shareUrl && (
                  <div className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50 p-2.5 sm:mx-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-blue-800">رابط الاختبار الإلكتروني ({EXAM_NAT_INDICATOR_LABEL})</p>
                      <p className="truncate text-[10px] text-blue-700" dir="ltr">{shareUrl}</p>
                    </div>
                    <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1 text-xs border-blue-300 text-blue-700" onClick={() => { navigator.clipboard.writeText(shareUrl); toast.success("تم نسخ الرابط"); }}>
                      <Copy className="w-3 h-3" />نسخ الرابط
                    </Button>
                  </div>
                )}
                {sharedExamId && (
                  <div className="mx-3 mb-3 rounded-lg border border-violet-200 bg-violet-50 p-3 sm:mx-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-violet-900">تسليمات الاختبار الإلكتروني</p>
                        <p className="text-[10px] text-violet-700">تظهر أسماء الطلاب ونتائج التصحيح الآلي فقط؛ تبقى الإجابات التفصيلية خاصة.</p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => onlineResponses.refetch()} disabled={onlineResponses.isFetching} className="h-7 gap-1 border-violet-300 text-xs text-violet-700">
                        {onlineResponses.isFetching ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}تحديث
                      </Button>
                    </div>
                    {onlineResponses.isLoading ? (
                      <div className="flex items-center gap-1.5 py-2 text-[11px] text-violet-700"><Loader2 className="h-3.5 w-3.5 animate-spin" />جاري تحميل التسليمات...</div>
                    ) : onlineResponses.error ? (
                      <p role="alert" className="py-2 text-[11px] text-rose-700">تعذر تحميل التسليمات. أعد التحديث؛ لم نعتبر القائمة الفارغة نتيجة صحيحة.</p>
                    ) : responseRows.length ? (
                      <div className="overflow-x-auto rounded-md border border-violet-100 bg-white">
                        <table className="w-full min-w-[480px] text-right text-[11px]">
                          <thead className="bg-violet-50 text-violet-800"><tr><th className="px-3 py-2">الطالب</th><th className="px-3 py-2">المعرف</th><th className="px-3 py-2">النتيجة الآلية</th><th className="px-3 py-2">وقت التسليم</th></tr></thead>
                          <tbody>{responseRows.map((response) => <tr key={response.id} className="border-t border-violet-50 text-slate-700"><td className="px-3 py-2 font-medium">{response.studentName}</td><td className="px-3 py-2">{response.studentId || "—"}</td><td className="px-3 py-2 font-semibold text-emerald-700">{response.autoScore} / {response.autoMaxScore}</td><td className="px-3 py-2">{new Date(response.submittedAt).toLocaleString("ar-SA")}</td></tr>)}</tbody>
                        </table>
                      </div>
                    ) : <p className="py-2 text-[11px] text-violet-700">لا توجد تسليمات حتى الآن. حدّث القائمة عند وصول إجابات الطلاب.</p>}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-violet-800">
                      <span>الصفحة {responseCursors.length} — {responseRows.length} تسليمات{responsePage?.nextCursor ? "؛ توجد صفحة أخرى" : ""}</span>
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" disabled={responseCursors.length === 1 || onlineResponses.isFetching} onClick={() => setResponseCursors(previous => previous.slice(0, -1))}>السابق</Button>
                        <Button size="sm" variant="outline" disabled={!responsePage?.nextCursor || onlineResponses.isFetching} onClick={() => { const nextCursor = responsePage?.nextCursor; if (nextCursor) setResponseCursors(previous => [...previous, nextCursor]); }}>التالي</Button>
                      </div>
                    </div>
                  </div>
                )}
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
                  <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors shrink-0">
                    <input type="checkbox" checked={showAnswers} onChange={(e) => setShowAnswers(e.target.checked)} className="rounded border-gray-300" />
                    إظهار الإجابات
                  </label>
                  <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1 text-xs h-8 shrink-0">
                    <Printer className="w-3.5 h-3.5" /><span className="hidden sm:inline">طباعة</span>
                  </Button>
                </div>
              </div>
              {/* Preview Content - A4 مضغوط بـ transform: scale() */}
              <div ref={previewContainerRef} className={`bg-gray-200 overflow-auto ${fullscreen ? "h-[calc(100vh-52px)]" : "max-h-[80vh] rounded-b-xl border-x border-b border-gray-200"}`} style={{ padding: '8px 4px', minHeight: '200px' }}>
                <div style={{ width: `${wrapperWidth}px`, height: `${wrapperHeight}px`, margin: '0 auto', position: 'relative', overflow: 'hidden' }}>
                  <div style={{ width: `${A4_WIDTH_PX}px`, transformOrigin: 'top right', transform: `scale(${previewScale})`, transition: 'transform 0.15s ease-out' }}>
                    <div id="exam-preview-content" ref={previewPageRef} style={{ fontFamily: "'Cairo', sans-serif", direction: 'rtl', width: '210mm' }}>
                      <ExamPreview title={title} subject={subject} grade={grade} semester={semester} duration={duration}
                        questions={questions} theme={selectedTheme} fontFamily={selectedFont} showAnswers={showAnswers} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      </main>

      <AlertDialog open={pendingReviewAction !== null} onOpenChange={(open) => { if (!open) setPendingReviewAction(null); }}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>تنبيه: توجد أسئلة غير مكتملة أو بلا إجابة نموذجية</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-xs leading-6 text-slate-600">
                <p>
                  تم رصد <strong>{examReview.unansweredCount}</strong> سؤال بحاجة إلى مراجعة قبل{" "}
                  {pendingReviewAction === "share" ? "نشر الاختبار الإلكتروني" : pendingReviewAction === "print" ? "الطباعة" : "تصدير PDF"}:
                </p>
                <ul className="max-h-40 overflow-auto list-disc pr-4 space-y-1 text-slate-700">
                  {examReview.incompleteItems.map(item => (
                    <li key={item.id}>
                      <strong>س{item.questionNumber}:</strong> {item.reasons.join(" · ")}
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-start gap-2">
            <AlertDialogCancel
              onClick={() => {
                setPendingReviewAction(null);
                setView("editor");
                setFullscreen(false);
              }}
            >
              العودة لمراجعة الأسئلة
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmPendingReviewAction}
              className="bg-amber-700 text-white hover:bg-amber-800"
            >
              المتابعة رغم التنبيهات
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

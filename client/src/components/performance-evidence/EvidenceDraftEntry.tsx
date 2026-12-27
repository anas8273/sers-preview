import React, { useMemo, useState } from "react";
import { BookOpen, CheckCircle2, FileUp, Lightbulb, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  resolveRoleCriterionPracticeIndicators,
} from "./CriterionPracticeOutline";
import {
  TEACHER_DOMAIN_COACHING_EXAMPLES,
  convertHijriToGregorianIso,
  createTruthfulSelfDescriptionEvidence,
  deriveEvidenceMaturityFacts,
  formatGregorianToHijriRiyadh,
  validateEvidenceDate,
  type CriterionLike,
  type ExtendedEvidenceItem,
  type PracticePartKey,
} from "./evidence-lifecycle";
import {
  isFutureIntentOrPlanText,
  isSubstantiveExecutionText,
  validateEvidenceUrl,
} from "@shared/performance-evidence-coverage";

export interface EvidenceDraftEntryProps {
  jobId?: string;
  allCriteria: readonly CriterionLike[];
  activeCriterionId: string | null;
  onTriggerFileUpload: () => void;
  onAddDraftEvidence: (criterionId: string, evidence: ExtendedEvidenceItem) => void;
}

const INDICATOR_TO_PRACTICE_PART_ORDER: readonly PracticePartKey[] = [
  "classroom_use",
  "resource",
  "differentiation",
  "peer_sharing",
];

type EntryMode = "none" | "document_done" | "need_idea";

export function EvidenceDraftEntry({
  jobId = "teacher",
  allCriteria,
  activeCriterionId,
  onTriggerFileUpload,
  onAddDraftEvidence,
}: EvidenceDraftEntryProps) {
  const [mode, setMode] = useState<EntryMode>("none");
  const [targetCriterionId, setTargetCriterionId] = useState<string>(
    activeCriterionId || allCriteria[0]?.id || "",
  );
  const [summary, setSummary] = useState("");
  const [executionDate, setExecutionDate] = useState("");
  const [hijriDateInput, setHijriDateInput] = useState("");
  const [plannedDate, setPlannedDate] = useState("");
  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState("");
  const [hasArtifactNow, setHasArtifactNow] = useState(false);
  const [artifactUrl, setArtifactUrl] = useState("");
  const [selectedIndicatorIds, setSelectedIndicatorIds] = useState<string[]>([]);
  const [ideaSubjectKey, setIdeaSubjectKey] = useState<string>("القراءة — الصف الثالث الابتدائي");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [planValidationError, setPlanValidationError] = useState<string | null>(null);

  const selectedCriterion =
    allCriteria.find(c => c.id === (targetCriterionId || activeCriterionId)) ?? allCriteria[0];

  // F07 / NEW-AI-008: Grounded role- and criterion-specific practice indicators (NEVER 4 repeated generic checkboxes!)
  const roleCriterionIndicators = useMemo(
    () =>
      selectedCriterion
        ? resolveRoleCriterionPracticeIndicators(jobId, selectedCriterion.id, selectedCriterion.title)
        : [],
    [jobId, selectedCriterion],
  );

  const activeIndicatorIds = useMemo(() => {
    const validIds = new Set(roleCriterionIndicators.map(i => i.id));
    const filtered = selectedIndicatorIds.filter(id => validIds.has(id));
    if (filtered.length > 0) return filtered;
    return roleCriterionIndicators[0] ? [roleCriterionIndicators[0].id] : [];
  }, [roleCriterionIndicators, selectedIndicatorIds]);

  const toggleIndicator = (indicatorId: string) => {
    setSelectedIndicatorIds(prev => {
      const base = prev.length > 0 ? prev : activeIndicatorIds;
      return base.includes(indicatorId)
        ? (base.length > 1 ? base.filter(id => id !== indicatorId) : base)
        : [...base, indicatorId];
    });
  };

  const resolvedPracticeParts: PracticePartKey[] = useMemo(() => {
    const parts = new Set<PracticePartKey>();
    roleCriterionIndicators.forEach((ind, idx) => {
      if (activeIndicatorIds.includes(ind.id)) {
        parts.add(INDICATOR_TO_PRACTICE_PART_ORDER[idx % INDICATOR_TO_PRACTICE_PART_ORDER.length]!);
      }
    });
    return parts.size > 0 ? Array.from(parts) : ["classroom_use"];
  }, [roleCriterionIndicators, activeIndicatorIds]);

  const selectedIndicatorKeywords = useMemo(
    () =>
      roleCriterionIndicators
        .filter(ind => activeIndicatorIds.includes(ind.id))
        .flatMap(ind => [ind.titleAr, ...ind.keywords.slice(0, 2)]),
    [roleCriterionIndicators, activeIndicatorIds],
  );

  const handleSaveExecutedWork = () => {
    if (!selectedCriterion) return;
    if (!isSubstantiveExecutionText(summary)) {
      setValidationError("اكتب وصفًا واضحًا للعمل الذي نفّذته فعليًا (لا يكفي رمز أو تاريخ أو نص مختصر جدًا).");
      return;
    }
    if (isFutureIntentOrPlanText(summary)) {
      setValidationError(
        "النص يعبّر عن خطة مقترحة أو نية تنفيذ مستقبلية ولا يُحتسب تنفيذًا موثّقًا. احفظه من خيار «أحتاج فكرة للتطبيق» كمادة مساندة أولًا.",
      );
      return;
    }
    if (executionDate.trim()) {
      const dateCheck = validateEvidenceDate(executionDate, { mode: "execution" });
      if (!dateCheck.valid) {
        setValidationError(dateCheck.reasonAr);
        return;
      }
    }

    const subId = selectedCriterion.subEvidences[0]?.id ?? `${selectedCriterion.id}_sub`;
    const evId = `ev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (hasArtifactNow) {
      const dateCheck = validateEvidenceDate(executionDate, { mode: "execution" });
      if (!dateCheck.valid) {
        setValidationError(
          dateCheck.reasonCode === "empty_date"
            ? "يلزم تحديد تاريخ التنفيذ الفعلي مع رابط المرفق."
            : dateCheck.reasonAr,
        );
        return;
      }
      const urlCheck = validateEvidenceUrl(artifactUrl);
      if (!urlCheck.valid) {
        setValidationError(urlCheck.reasonAr);
        return;
      }
      setValidationError(null);

      const ev: ExtendedEvidenceItem = {
        id: evId,
        subEvidenceId: subId,
        type: "link",
        text: summary.trim(),
        link: urlCheck.normalizedUrl,
        uploadedUrl: urlCheck.normalizedUrl,
        fileData: null,
        fileName: "",
        displayAs: "qr",
        priority: "essential",
        materialRole: "execution_proof",
        countsAsExecutionProof: true,
        applied: true,
        executionDate: executionDate.trim(),
        subject: subject.trim() || undefined,
        grade: grade.trim() || undefined,
        practiceParts: resolvedPracticeParts,
        lifecycleStatus: "saved_locally",
        originalPreserved: true,
        formData: {
          evidence_desc: summary.trim(),
          date: executionDate.trim(),
        },
        keywords: selectedIndicatorKeywords.slice(0, 6),
        showBarcode: true,
      };
      ev.maturityFacts = deriveEvidenceMaturityFacts(ev);
      onAddDraftEvidence(selectedCriterion.id, ev);
    } else {
      setValidationError(null);
      // Truthful self-description without independent artifact — NEVER silently counted as verified proof!
      const ev = createTruthfulSelfDescriptionEvidence({
        id: evId,
        subEvidenceId: subId,
        summary: summary.trim(),
        executionDate: executionDate.trim() || null,
        subject,
        grade,
        practiceParts: resolvedPracticeParts,
      });
      ev.keywords = selectedIndicatorKeywords.slice(0, 6);
      onAddDraftEvidence(selectedCriterion.id, ev);
    }

    setSummary("");
    setExecutionDate("");
    setArtifactUrl("");
    setMode("none");
  };

  const resolveGroundedIdeaPreview = () => {
    if (!selectedCriterion) {
      return {
        previewText: "جهّز مادة قابلة للتطبيق، ثم وثّق التطبيق الفعلي بتاريخ وسياق وعينة مجهّلة.",
        reflectionQuestionAr: null as string | null,
      };
    }
    const coaching = TEACHER_DOMAIN_COACHING_EXAMPLES.find(x => x.criterionId === selectedCriterion.id);
    if (selectedCriterion.id === "std-4" && coaching?.differentiationIdeasBySubject?.[ideaSubjectKey]) {
      return {
        previewText: coaching.differentiationIdeasBySubject[ideaSubjectKey]!,
        reflectionQuestionAr: coaching.reflectionQuestionAr,
      };
    }
    if (coaching) {
      return {
        previewText: coaching.exampleAr,
        reflectionQuestionAr: coaching.reflectionQuestionAr,
      };
    }
    const firstIndicator = roleCriterionIndicators[0];
    const firstSubDesc = selectedCriterion.subEvidences.find(s => s.description?.trim())?.description?.trim();
    return {
      previewText: firstIndicator
        ? `${firstIndicator.titleAr} — ${firstIndicator.gapHintAr}${firstSubDesc ? ` (أمثلة شواهد: ${firstSubDesc})` : ""}`
        : `تطبيق موثّق لبند «${selectedCriterion.title}» مع قرينة مؤرخة وملاحظة أثر واضحة.`,
      reflectionQuestionAr: `ما القرينة المؤرخة التي تثبت تحقق «${selectedCriterion.title}» وفق مهام دورك الفعلي؟`,
    };
  };

  const handleCreateIdeaMaterial = () => {
    if (!selectedCriterion) return;
    let normalizedPlannedDate: string | null = null;
    if (plannedDate.trim()) {
      const planDateCheck = validateEvidenceDate(plannedDate, { mode: "planning" });
      if (!planDateCheck.valid) {
        setPlanValidationError(planDateCheck.reasonAr);
        return;
      }
      normalizedPlannedDate = planDateCheck.normalizedIso;
    }
    setPlanValidationError(null);
    const subId = selectedCriterion.subEvidences[0]?.id ?? `${selectedCriterion.id}_sub`;
    const grounded = resolveGroundedIdeaPreview();
    const ideaText =
      selectedCriterion.id === "std-4"
        ? `مقترح مادة للتطبيق (${ideaSubjectKey}): ${grounded.previewText}`
        : `مقترح مادة للتطبيق (${selectedCriterion.title}): ${grounded.previewText}`;

    const ev: ExtendedEvidenceItem = {
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      subEvidenceId: subId,
      type: "text",
      text: ideaText,
      link: "",
      fileData: null,
      fileName: "",
      displayAs: "image",
      priority: "supporting",
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      applied: false,
      executionDate: null, // Unknown date on unused material — NEVER treated as execution!
      plannedDate: normalizedPlannedDate,
      practiceParts: ["resource"],
      lifecycleStatus: "saved_locally",
      maturityFacts: ["idea", "supporting_material"],
      missingSourceNote: "مادة مقترحة قبل التطبيق — لا ترفع تغطية التنفيذ حتى تُطبّق فعليًا وتُوثّق بتاريخ وأثر.",
      formData: {
        report_title: `فكرة مادة للتطبيق — ${selectedCriterion.title}`,
        ...(normalizedPlannedDate ? { planned_date: normalizedPlannedDate } : {}),
      },
      keywords: ["فكرة", "مادة للتطبيق"],
      showBarcode: false,
    };
    onAddDraftEvidence(selectedCriterion.id, ev);
    setPlannedDate("");
    setMode("none");
  };

  const downloadEditablePrepFile = (kind: "student_worksheet" | "teacher_guide" | "presentation_outline") => {
    if (!selectedCriterion) return;
    const grounded = resolveGroundedIdeaPreview();
    const titlePrefix =
      kind === "student_worksheet"
        ? "ورقة_الطالب"
        : kind === "teacher_guide"
          ? "دليل_المعلم"
          : "مسودة_العرض";
    const body =
      kind === "student_worksheet"
        ? `# ورقة عمل الطالب (مادة تحضير قبل التطبيق)\nالبند: ${selectedCriterion.title}\nالصف/المجموعة: ${grade || "يُحدد قبل الطباعة"}\nالمادة: ${subject || ideaSubjectKey}\n\n## النشاط المطلوب\n${grounded.previewText}\n\n## مساحة استجابة الطالب\n1. ___________________________\n2. ___________________________\n`
        : kind === "teacher_guide"
          ? `# دليل المعلم (مادة تحضير قبل التطبيق)\nالبند: ${selectedCriterion.title}\nالمادة/الصف: ${subject || ideaSubjectKey} ${grade}\nموعد التخطيط المقترح: ${plannedDate || "غير محدد"}\n\n## الممارسة المقترحة\n${grounded.previewText}\n\n## القرينة المطلوبة بعد التنفيذ الفعلي\n- عينة عمل مجهّلة + تاريخ التنفيذ الفعلي + وصف مختصر للأثر.\n\n## سؤال التحقق التربوي\n${grounded.reflectionQuestionAr || "ما الذي تغيّر في تعلّم الطلاب بعد التطبيق؟"}\n`
          : `# مسودة عرض الدرس (قابلة للتعديل)\n## الشريحة 1: العنوان والهدف\n${selectedCriterion.title}\n\n## الشريحة 2: النشاط التطبيقي\n${grounded.previewText}\n\n## الشريحة 3: التحقق والقياس البعدي\n${grounded.reflectionQuestionAr || "بطاقة خروج وقياس قصير لملاحظة الأثر."}\n`;
    try {
      const blob = new Blob([body], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${titlePrefix}_${selectedCriterion.id}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // non-browser test environments
    }
  };

  return (
    <Card data-testid="p2-direct-entry-bar" className="mb-4 border-teal-200/80 bg-gradient-to-l from-teal-50/60 to-background shadow-sm">
      <CardContent className="p-3 sm:p-4 space-y-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm sm:text-base font-extrabold text-foreground">
            ما الذي تريد إنجازه اليوم في شواهدك؟
          </h2>
          <p className="text-xs text-muted-foreground">
            ابدأ مباشرةً من وضعك الحالي بلا معالج إجباري — وسيحفظ النظام مسودتك ويميز المادة المساندة عن التنفيذ الموثّق.
          </p>
        </div>

        {/* 3 Direct Entry Choices (Mobile-first 44px touch targets) */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Button
            type="button"
            variant="default"
            onClick={onTriggerFileUpload}
            className="min-h-[46px] justify-start gap-2 bg-teal-700 hover:bg-teal-800 text-xs sm:text-sm font-bold"
          >
            <FileUp className="h-4 w-4 shrink-0" />
            <span>عندي شواهد وأبي أصنفها</span>
          </Button>
          <Button
            type="button"
            variant={mode === "document_done" ? "default" : "outline"}
            onClick={() => setMode(m => (m === "document_done" ? "none" : "document_done"))}
            className="min-h-[46px] justify-start gap-2 border-teal-300 text-xs sm:text-sm font-bold"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-700" />
            <span>نفّذت عملًا وأبي أوثّقه</span>
          </Button>
          <Button
            type="button"
            variant={mode === "need_idea" ? "default" : "outline"}
            onClick={() => setMode(m => (m === "need_idea" ? "none" : "need_idea"))}
            className="min-h-[46px] justify-start gap-2 border-blue-300 text-xs sm:text-sm font-bold"
          >
            <Lightbulb className="h-4 w-4 shrink-0 text-blue-600" />
            <span>أحتاج أجهز شاهد</span>
          </Button>
        </div>

        {/* Path 2: Document executed work (truthful self-description or source-backed) */}
        {mode === "document_done" && (
          <div className="rounded-xl border border-teal-200 bg-background p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-bold text-teal-900">توثيق عمل منفّذ</span>
              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900 text-[10px]">
                الوصف الذاتي وحده لا يُحتسب دليلًا مستقلًا دون مصدر وتاريخ تنفيذ
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="block text-xs font-semibold">
                البند المرتبط
                <select
                  value={targetCriterionId}
                  onChange={e => setTargetCriterionId(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  {allCriteria.map((c, idx) => (
                    <option key={c.id} value={c.id}>
                      {idx + 1}. {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold">
                تاريخ التنفيذ الفعلي (ميلادي · بتوقيت الرياض)
                <input
                  type="date"
                  value={executionDate}
                  onChange={e => setExecutionDate(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                />
                {executionDate && (() => {
                  const hijri = formatGregorianToHijriRiyadh(executionDate);
                  return hijri ? (
                    <span className="mt-0.5 block text-[10px] font-medium text-teal-700">
                      الموافق هجريًا (أم القرى): {hijri.hijriAr}
                    </span>
                  ) : null;
                })()}
              </label>
              <label className="block text-xs font-semibold">
                أو أدخل تاريخًا هجريًا للتحويل التلقائي (مثال: 1448-04-04)
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="text"
                    value={hijriDateInput}
                    onChange={e => setHijriDateInput(e.target.value)}
                    placeholder="1448-04-04"
                    className="min-h-[42px] flex-1 rounded-lg border border-border bg-background px-2.5 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[42px] text-[11px]"
                    onClick={() => {
                      const converted = convertHijriToGregorianIso(hijriDateInput);
                      if (!converted.valid) {
                        setValidationError(converted.reasonAr);
                        return;
                      }
                      setValidationError(null);
                      setExecutionDate(converted.gregorianIso);
                    }}
                  >
                    تحويل
                  </Button>
                </div>
              </label>
              <label className="block text-xs font-semibold">
                المادة / التخصص (اختياري)
                <input
                  type="text"
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  placeholder="مثال: لغتي / الرياضيات"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                />
              </label>
              <label className="block text-xs font-semibold">
                الصف / المجموعة (اختياري)
                <input
                  type="text"
                  value={grade}
                  onChange={e => setGrade(e.target.value)}
                  placeholder="مثال: الصف الثالث الابتدائي"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                />
              </label>
            </div>

            <label className="block text-xs font-semibold">
              ماذا نفّذت فعليًا؟ وما الملاحظة أو الأثر؟
              <textarea
                rows={3}
                value={summary}
                onChange={e => setSummary(e.target.value)}
                placeholder="صف التطبيق الواقعي كما حدث، ومَن شارك، وكيف عالجت اختلاف مستويات المتعلمين..."
                className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-xs"
              />
            </label>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-muted-foreground">
                مؤشرات الممارسة التي يغطيها هذا العمل ضمن «{selectedCriterion?.title}»:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {roleCriterionIndicators.map(ind => (
                  <button
                    key={ind.id}
                    type="button"
                    onClick={() => toggleIndicator(ind.id)}
                    className={`min-h-[36px] rounded-full border px-2.5 py-1 text-right text-[11px] font-medium ${
                      activeIndicatorIds.includes(ind.id)
                        ? "border-teal-700 bg-teal-700 text-white"
                        : "border-border bg-muted/40 text-foreground"
                    }`}
                  >
                    {ind.titleAr}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasArtifactNow}
                  onChange={e => setHasArtifactNow(e.target.checked)}
                />
                <span>لدي رابط مرفق منقّح (مجهّل بيانات الطلاب) يثبت التنفيذ الآن</span>
              </label>
              {hasArtifactNow ? (
                <input
                  type="url"
                  dir="ltr"
                  value={artifactUrl}
                  onChange={e => setArtifactUrl(e.target.value)}
                  placeholder="https://..."
                  className="min-h-[40px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                />
              ) : (
                <p className="flex items-start gap-1.5 text-[11px] text-amber-800">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    سيُحفظ سجلًّا صادقًا كـ«وصف ذاتي مساند» يوضح المصدر الناقص (عينة مجهّلة أو ملاحظة صفية) دون احتسابه تنفيذًا معتمدًا حتى يُرفق الدليل.
                  </span>
                </p>
              )}
            </div>

            {validationError && <p className="text-xs font-semibold text-red-700">{validationError}</p>}

            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setMode("none")} className="min-h-[40px] text-xs">
                إلغاء
              </Button>
              <Button type="button" size="sm" onClick={handleSaveExecutedWork} className="min-h-[40px] bg-teal-700 hover:bg-teal-800 text-xs">
                حفظ في البند المحدد
              </Button>
            </div>
          </div>
        )}

        {/* Path 3: Need an idea (creates supporting_material / idea, NEVER execution credit) */}
        {mode === "need_idea" && (
          <div className="rounded-xl border border-blue-200 bg-background p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-blue-900">
                <BookOpen className="h-4 w-4" />
                بدء من فكرة ومادة للتطبيق
              </span>
              <Badge variant="outline" className="border-blue-300 bg-blue-50 text-blue-900 text-[10px]">
                مادة للتطبيق (لا ترفع نسبة التنفيذ قبل التطبيق الفعلي)
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="block text-xs font-semibold">
                اختر المعيار
                <select
                  value={targetCriterionId}
                  onChange={e => setTargetCriterionId(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  {allCriteria.map((c, idx) => (
                    <option key={c.id} value={c.id}>
                      {idx + 1}. {c.title}
                    </option>
                  ))}
                </select>
              </label>

              {selectedCriterion?.id === "std-4" && (
                <label className="block text-xs font-semibold">
                  مثال تخصصي لتنويع التدريس
                  <select
                    value={ideaSubjectKey}
                    onChange={e => setIdeaSubjectKey(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value="القراءة — الصف الثالث الابتدائي">القراءة — الصف الثالث الابتدائي</option>
                    <option value="الرياضيات — الصف السادس الابتدائي">الرياضيات — الصف السادس الابتدائي</option>
                    <option value="العلوم — المرحلة المتوسطة">العلوم — المرحلة المتوسطة</option>
                  </select>
                </label>
              )}
              <label className="block text-xs font-semibold">
                موعد تذكير التخطيط المستقبلي (اختياري — مسموح في التخطيط فقط)
                <input
                  type="date"
                  value={plannedDate}
                  onChange={e => setPlannedDate(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                />
              </label>
            </div>

            {planValidationError && (
              <p className="text-xs font-semibold text-red-700">{planValidationError}</p>
            )}

            {(() => {
              const { previewText, reflectionQuestionAr } = resolveGroundedIdeaPreview();
              return (
                <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-3 text-xs space-y-2">
                  <p className="font-bold text-blue-950">{previewText}</p>
                  {reflectionQuestionAr && (
                    <p className="text-blue-800">سؤال التحقق بعد التطبيق: {reflectionQuestionAr}</p>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button type="button" size="sm" variant="outline" className="h-8 text-[11px] bg-white" onClick={() => downloadEditablePrepFile("student_worksheet")}>
                      تنزيل ورقة الطالب (قابلة للتعديل)
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-8 text-[11px] bg-white" onClick={() => downloadEditablePrepFile("teacher_guide")}>
                      تنزيل دليل المعلم
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-8 text-[11px] bg-white" onClick={() => downloadEditablePrepFile("presentation_outline")}>
                      تنزيل مسودة العرض
                    </Button>
                  </div>
                </div>
              );
            })()}

            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setMode("none")} className="min-h-[40px] text-xs">
                إغلاق
              </Button>
              <Button type="button" size="sm" onClick={handleCreateIdeaMaterial} className="min-h-[40px] bg-blue-700 hover:bg-blue-800 text-xs">
                حفظ كمادة للتطبيق (مساندة)
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

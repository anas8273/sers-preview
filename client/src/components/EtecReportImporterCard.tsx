import React, { useMemo, useRef, useState } from "react";
import {
  Upload,
  Sparkles,
  Loader2,
  Save,
  FileText,
  CheckCircle2,
  ShieldAlert,
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  Building2,
} from "lucide-react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
  type ReportFieldDefinition,
} from "@shared/report-projection";
import {
  REPORT_IDENTITY_TEXT_LIMIT,
  REPORT_IDENTITY_VERSION,
  hasForbiddenMinistryClaim,
  reportFontFamily,
} from "@shared/report-appearance";

export type EtecPlanKey = "operational" | "improvement" | "status" | "followup";

export interface EtecPlanReportPayload {
  key: EtecPlanKey;
  tabLabel: string;
  title: string;
  fields: Record<string, string>;
}

const DEFAULT_CUSTOM_TEMPLATE = REPORT_TEMPLATE_DEFINITIONS.custom;

function cloneMutableFieldDefinitions(defs: readonly ReportFieldDefinition[]) {
  return defs.map(field => ({
    key: field.key,
    label: field.label,
    type: field.type,
    ...(field.placeholder !== undefined ? { placeholder: field.placeholder } : {}),
    ...(field.options ? { options: [...field.options] } : {}),
    ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}),
    ...(field.rows !== undefined ? { rows: field.rows } : {}),
  }));
}

export function buildEtecReportDraftSaveInput(params: {
  workItemId: number;
  expectedRevision: number;
  fields: Record<string, string>;
  schoolName?: string;
  existingDraft?: {
    templateId?: string;
    templateVersionId?: string;
    themeId?: string;
    fontFamily?: string;
    fieldDefinitions?: readonly ReportFieldDefinition[];
  } | null;
}) {
  const existing = params.existingDraft;
  const fieldDefinitions = cloneMutableFieldDefinitions(
    existing?.fieldDefinitions?.length ? existing.fieldDefinitions : DEFAULT_CUSTOM_TEMPLATE.fields,
  );
  const allowedKeys = new Set(fieldDefinitions.map(f => f.key));
  const filteredFields = Object.fromEntries(
    Object.entries(params.fields).filter(([key, value]) => allowedKeys.has(key) && value.trim().length > 0),
  );
  const trimmedSchool = params.schoolName?.trim().slice(0, REPORT_IDENTITY_TEXT_LIMIT) ?? "";
  const safeSchoolName = trimmedSchool && !hasForbiddenMinistryClaim(trimmedSchool) ? trimmedSchool : "";

  return {
    workItemId: params.workItemId,
    expectedRevision: params.expectedRevision,
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId: existing?.templateId || DEFAULT_CUSTOM_TEMPLATE.id,
    templateVersionId:
      existing?.templateVersionId || `${DEFAULT_CUSTOM_TEMPLATE.id}@${DEFAULT_CUSTOM_TEMPLATE.version}`,
    themeId: existing?.themeId || "formal",
    fontFamily: reportFontFamily(existing?.fontFamily, "Cairo"),
    fieldDefinitions,
    fields: filteredFields,
    ...(safeSchoolName
      ? {
          reportIdentity: {
            version: REPORT_IDENTITY_VERSION,
            schoolName: safeSchoolName,
          },
        }
      : {}),
    evidenceAssetIds: [] as number[],
  };
}

const MAX_REPORT_FIELD_CHARS = 19_000;

function clampField(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.length <= MAX_REPORT_FIELD_CHARS
    ? trimmed
    : `${trimmed.slice(0, MAX_REPORT_FIELD_CHARS - 1)}…`;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(item => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

function formatDomainSummaryText(domainSummary: unknown): string {
  if (!Array.isArray(domainSummary) || domainSummary.length === 0) return "";
  return domainSummary
    .map((entry: any, idx: number) => {
      if (!entry || typeof entry !== "object") return "";
      const domain = String(entry.domain ?? `المجال ${idx + 1}`).trim();
      const level = String(entry.level ?? "").trim();
      const strengths = asStringList(entry.strengths);
      const gaps = asStringList(entry.gaps);
      const lines = [`${idx + 1}. ${domain}${level ? ` — المستوى: ${level}` : ""}`];
      if (strengths.length > 0) lines.push(`   • نقاط القوة: ${strengths.join("؛ ")}`);
      if (gaps.length > 0) lines.push(`   • فجوات التحسين: ${gaps.join("؛ ")}`);
      return lines.join("\n");
    })
    .filter(Boolean)
    .join("\n");
}

function formatFallbackPlanJson(planObj: unknown): string {
  if (!planObj || typeof planObj !== "object") return "";
  try {
    return JSON.stringify(planObj, null, 2);
  } catch {
    return String(planObj);
  }
}

/**
 * Converts the structured 4-plan response from `etecPlan.extractFromReport` into
 * rich `reportDraft.save` payloads so ZERO extracted content is discarded.
 */
export function buildEtecPlanReportPayloads(
  result: Record<string, any>,
  meta: { schoolName?: string; academicYear?: string },
): EtecPlanReportPayload[] {
  const schoolLabel = meta.schoolName?.trim() || "المدرسة";
  const yearLabel = meta.academicYear?.trim() || "1448هـ";
  const overallLevel = String(result.overallLevel ?? "قيد المراجعة").trim();
  const domainSummaryText = formatDomainSummaryText(result.domainSummary);
  const advisoryLine =
    "مسودة قيادية مقترحة بناءً على تقرير التقويم الخارجي (ETEC) — تخضع لمراجعة واعتماد مدير المدرسة قبل التجميد الرسمي.";

  // 1. Operational Plan
  const op = (result.operationalPlan ?? {}) as Record<string, any>;
  const opGoals = Array.isArray(op.strategicGoals) ? op.strategicGoals : [];
  const opGoalsText = opGoals
    .map((g: any, i: number) => {
      const goal = String(g?.goal ?? "").trim();
      const domain = String(g?.domain ?? "").trim();
      return goal ? `${i + 1}. ${goal}${domain ? ` (${domain})` : ""}` : "";
    })
    .filter(Boolean)
    .join("\n");
  const opInitiativesLines: string[] = [];
  const opKpiLines: string[] = [];
  opGoals.forEach((g: any, gIdx: number) => {
    const initiatives = Array.isArray(g?.initiatives) ? g.initiatives : [];
    initiatives.forEach((init: any, iIdx: number) => {
      const name = String(init?.name ?? "").trim();
      const ownerRole = String(init?.ownerRole ?? "").trim();
      const kpi = String(init?.kpi ?? "").trim();
      const quarter = String(init?.quarter ?? "").trim();
      if (name || ownerRole || kpi) {
        opInitiativesLines.push(
          `- [${gIdx + 1}.${iIdx + 1}] ${name || "مبادرة تنفيذية"}${ownerRole ? ` | المسؤول: ${ownerRole}` : ""}${quarter ? ` | الفترة: ${quarter}` : ""}${kpi ? ` | مؤشر الأداء: ${kpi}` : ""}`,
        );
      }
      if (kpi) opKpiLines.push(`- ${name ? `${name}: ` : ""}${kpi}`);
    });
  });

  const opSummaryParts = [
    `المدرسة: ${schoolLabel} | العام الدراسي: ${yearLabel}`,
    `المستوى العام المستخرج من تقرير التقويم الخارجي: ${overallLevel}`,
    domainSummaryText ? `\nملخص مجالات التقويم:\n${domainSummaryText}` : "",
  ].filter(Boolean);

  const opFields: Record<string, string> = {};
  const opSummary = clampField(opSummaryParts.join("\n"));
  const opObjectives = clampField(opGoalsText);
  const opImplementation = clampField(
    opInitiativesLines.length > 0 ? opInitiativesLines.join("\n") : formatFallbackPlanJson(op),
  );
  const opImpact = clampField(opKpiLines.join("\n"));
  const opRecommendations = clampField(advisoryLine);
  if (opSummary) opFields.summary = opSummary;
  if (opObjectives) opFields.objectives = opObjectives;
  opFields.audience = `الهيئة الإدارية والتعليمية بـ ${schoolLabel}`;
  if (opImplementation) opFields.implementation = opImplementation;
  if (opImpact) opFields.impact = opImpact;
  if (opRecommendations) opFields.recommendations = opRecommendations;

  // 2. Improvement Plan
  const imp = (result.improvementPlan ?? {}) as Record<string, any>;
  const priorityGaps = Array.isArray(imp.priorityGaps) ? imp.priorityGaps : [];
  const impObjectivesLines: string[] = [];
  const impActionLines: string[] = [];
  const impMetricLines: string[] = [];
  const impRootCauses: string[] = [];
  priorityGaps.forEach((g: any, idx: number) => {
    const code = String(g?.indicatorCode ?? "").trim();
    const gap = String(g?.gap ?? "").trim();
    const rootCause = String(g?.rootCause ?? "").trim();
    const actions = asStringList(g?.actions);
    const targetMetric = String(g?.targetMetric ?? "").trim();
    const timeline = String(g?.timeline ?? "").trim();
    if (gap || code) {
      impObjectivesLines.push(`${idx + 1}. ${code ? `[${code}] ` : ""}${gap || "فجوة ذات أولوية"}`);
    }
    const block = [
      `${idx + 1}. ${code ? `[${code}] ` : ""}${gap || "فجوة تحسين"}`,
      rootCause ? `   • السبب الجذري: ${rootCause}` : "",
      actions.length > 0 ? `   • إجراءات التحسين:\n     - ${actions.join("\n     - ")}` : "",
      targetMetric ? `   • المؤشر المستهدف: ${targetMetric}` : "",
      timeline ? `   • الإطار الزمني: ${timeline}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (block) impActionLines.push(block);
    if (targetMetric) impMetricLines.push(`- ${code ? `[${code}] ` : ""}${targetMetric}${timeline ? ` (${timeline})` : ""}`);
    if (rootCause) impRootCauses.push(`- ${code ? `[${code}] ` : ""}${rootCause}`);
  });

  const impFields: Record<string, string> = {};
  impFields.summary = clampField(
    [
      `خطة التحسين المدرسي لـ ${schoolLabel} — العام الدراسي ${yearLabel}`,
      `المستوى العام: ${overallLevel} | عدد الفجوات ذات الأولوية: ${priorityGaps.length}`,
      domainSummaryText ? `\nنتائج المجالات:\n${domainSummaryText}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  if (impObjectivesLines.length > 0) impFields.objectives = clampField(impObjectivesLines.join("\n"));
  impFields.audience = `لجنة التميز والجودة وفرق التحسين في ${schoolLabel}`;
  impFields.implementation = clampField(
    impActionLines.length > 0 ? impActionLines.join("\n\n") : formatFallbackPlanJson(imp),
  );
  if (impMetricLines.length > 0) impFields.impact = clampField(impMetricLines.join("\n"));
  impFields.recommendations = clampField(
    [
      impRootCauses.length > 0 ? `الأسباب الجذرية المرصودة:\n${impRootCauses.join("\n")}` : "",
      advisoryLine,
    ]
      .filter(Boolean)
      .join("\n\n"),
  );

  // 3. School Status Report
  const status = (result.schoolStatusReport ?? {}) as Record<string, any>;
  const execSummary = String(status.executiveSummary ?? "").trim();
  const keyStrengths = asStringList(status.keyStrengths);
  const priorityRisks = asStringList(status.priorityRisks);

  const statusFields: Record<string, string> = {};
  statusFields.summary = clampField(
    [
      `تقرير واقع المدرسة: ${schoolLabel} — العام الدراسي ${yearLabel}`,
      `المستوى المستخرج: ${overallLevel}`,
      execSummary ? `\nالملخص التنفيذي:\n${execSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  statusFields.audience = `إدارة المدرسة ومجلس المدرسة وأصحاب المصلحة في ${schoolLabel}`;
  if (domainSummaryText) {
    statusFields.implementation = clampField(`تحليل المجالات الأربعة:\n${domainSummaryText}`);
  } else {
    const fallback = clampField(formatFallbackPlanJson(status));
    if (fallback) statusFields.implementation = fallback;
  }
  if (keyStrengths.length > 0) {
    statusFields.results = clampField(keyStrengths.map((s, i) => `${i + 1}. ${s}`).join("\n"));
  }
  statusFields.recommendations = clampField(
    [
      priorityRisks.length > 0
        ? `المخاطر والأولويات التي تتطلب معالجة:\n${priorityRisks.map((r, i) => `${i + 1}. ${r}`).join("\n")}`
        : "",
      advisoryLine,
    ]
      .filter(Boolean)
      .join("\n\n"),
  );

  // 4. Follow-up Plan
  const followup = (result.followupPlan ?? {}) as Record<string, any>;
  const checkpoints = Array.isArray(followup.checkpoints) ? followup.checkpoints : [];
  const checkpointLines: string[] = [];
  const evidenceChecklist: string[] = [];
  checkpoints.forEach((cp: any, idx: number) => {
    const period = String(cp?.period ?? `المحطة ${idx + 1}`).trim();
    const focusDomain = String(cp?.focusDomain ?? "").trim();
    const verificationEvidence = String(cp?.verificationEvidence ?? "").trim();
    const responsibleRole = String(cp?.responsibleRole ?? "").trim();
    checkpointLines.push(
      `${idx + 1}. ${period}${focusDomain ? ` — المجال: ${focusDomain}` : ""}${responsibleRole ? ` | المسؤول: ${responsibleRole}` : ""}${verificationEvidence ? `\n   • شواهد التحقق: ${verificationEvidence}` : ""}`,
    );
    if (verificationEvidence) {
      evidenceChecklist.push(`- ${period}: ${verificationEvidence}`);
    }
  });

  const followupFields: Record<string, string> = {};
  followupFields.summary = clampField(
    `خطة المتابعة والتنفيذ الدورية لـ ${schoolLabel} — العام الدراسي ${yearLabel}\nالمستوى المستخرج: ${overallLevel} | عدد محطات المتابعة: ${checkpoints.length}`,
  );
  followupFields.audience = `مدير المدرسة والوكلاء ولجنة التميز في ${schoolLabel}`;
  followupFields.implementation = clampField(
    checkpointLines.length > 0 ? checkpointLines.join("\n\n") : formatFallbackPlanJson(followup),
  );
  if (evidenceChecklist.length > 0) {
    followupFields.impact = clampField(`قائمة شواهد التحقق المطلوبة:\n${evidenceChecklist.join("\n")}`);
  }
  followupFields.recommendations = clampField(advisoryLine);

  return [
    {
      key: "operational",
      tabLabel: "1. الخطة التشغيلية",
      title: String(op.title ?? `الخطة التشغيلية — ${schoolLabel}`).trim().slice(0, 180) || `الخطة التشغيلية — ${schoolLabel}`,
      fields: opFields,
    },
    {
      key: "improvement",
      tabLabel: "2. خطة التحسين",
      title: String(imp.title ?? `خطة التحسين المدرسي — ${schoolLabel}`).trim().slice(0, 180) || `خطة التحسين المدرسي — ${schoolLabel}`,
      fields: impFields,
    },
    {
      key: "status",
      tabLabel: "3. تقرير واقع المدرسة",
      title: String(status.title ?? `تقرير واقع المدرسة — ${schoolLabel}`).trim().slice(0, 180) || `تقرير واقع المدرسة — ${schoolLabel}`,
      fields: statusFields,
    },
    {
      key: "followup",
      tabLabel: "4. خطة المتابعة",
      title: String(followup.title ?? `خطة المتابعة والتنفيذ — ${schoolLabel}`).trim().slice(0, 180) || `خطة المتابعة والتنفيذ — ${schoolLabel}`,
      fields: followupFields,
    },
  ];
}

function readPdfAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("تعذر قراءة ملف PDF"));
    reader.readAsDataURL(file);
  });
}

interface SavedPlanRecord {
  key: EtecPlanKey;
  workId: number;
  title: string;
  draftSaved: boolean;
}

interface FailedPlanRecord {
  key: EtecPlanKey;
  title: string;
  error: string;
}

export default function EtecReportImporterCard({ defaultSchoolName }: { defaultSchoolName?: string }) {
  const [, navigate] = useLocation();
  const [schoolName, setSchoolName] = useState(defaultSchoolName || "");
  const [academicYear, setAcademicYear] = useState("1448هـ");
  const [reportText, setReportText] = useState("");
  const [pdfDataUrl, setPdfDataUrl] = useState<string | undefined>();
  const [pdfFileName, setPdfFileName] = useState("");
  const [activePlanTab, setActivePlanTab] = useState<EtecPlanKey>("operational");
  const [result, setResult] = useState<Record<string, any> | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>();

  // Track partial/complete save state so retries never duplicate created works
  const [isSavingPlans, setIsSavingPlans] = useState(false);
  const [savingStepText, setSavingStepText] = useState("");
  const [savedPlans, setSavedPlans] = useState<Partial<Record<EtecPlanKey, SavedPlanRecord>>>({});
  const [failedPlans, setFailedPlans] = useState<FailedPlanRecord[]>([]);
  const savedPlansRef = useRef<Partial<Record<EtecPlanKey, SavedPlanRecord>>>({});

  const utils = trpc.useUtils();
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const writableOrgs = useMemo(
    () => (orgsQuery.data ?? []).filter(org => ["owner", "admin", "member"].includes(org.role)),
    [orgsQuery.data],
  );
  const activeOrgId = selectedOrgId ?? (writableOrgs.length === 1 ? writableOrgs[0]?.id : undefined);
  const activeOrg = writableOrgs.find(org => org.id === activeOrgId);
  const needsSchoolPick = writableOrgs.length > 1 && selectedOrgId === undefined;

  const extractMut = trpc.etecPlan.extractFromReport.useMutation();
  const createWorkMut = trpc.domain.work.create.useMutation();
  const saveReportDraftMut = trpc.domain.reportDraft.save.useMutation();

  const planPayloads = useMemo(() => {
    if (!result) return [];
    return buildEtecPlanReportPayloads(result, {
      schoolName: schoolName.trim() || activeOrg?.name || "",
      academicYear,
    });
  }, [result, schoolName, activeOrg?.name, academicYear]);

  const handlePdfPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== "application/pdf") {
      toast.error("يرجى اختيار ملف PDF فقط");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      toast.error("الحد الأقصى لحجم ملف PDF هو 6 ميغابايت");
      return;
    }
    try {
      const url = await readPdfAsDataUrl(file);
      setPdfDataUrl(url);
      setPdfFileName(file.name);
      toast.success(`تم إرفاق تقرير التقويم: ${file.name}`);
    } catch (err: any) {
      toast.error(err?.message || "تعذر قراءة ملف PDF");
    }
  };

  const handleGenerate = async () => {
    const effectiveSchool = schoolName.trim() || activeOrg?.name || "";
    if (effectiveSchool.length < 2) {
      toast.error("أدخل اسم المدرسة أولًا قبل تحليل التقرير");
      return;
    }
    try {
      const res = await extractMut.mutateAsync({
        schoolName: effectiveSchool,
        academicYear,
        reportText: reportText.trim() || undefined,
        fileDataUrl: pdfDataUrl,
      });
      setResult(res.plans);
      setSavedPlans({});
      savedPlansRef.current = {};
      setFailedPlans([]);
      toast.success("تم تحليل تقرير التقويم الخارجي وتوليد 4 خطط قيادية");
    } catch (err: any) {
      toast.error(err?.message || "تعذر تحليل تقرير التقويم");
    }
  };

  const handleSaveAllFour = async () => {
    if (!result || planPayloads.length === 0) return;
    if (needsSchoolPick) {
      toast.error("اختر المدرسة المستهدفة أولًا لحفظ الخطط الأربع ضمن نطاقها الرسمي.");
      return;
    }

    setIsSavingPlans(true);
    setFailedPlans([]);
    const nextSaved: Partial<Record<EtecPlanKey, SavedPlanRecord>> = { ...savedPlansRef.current };
    const nextFailed: FailedPlanRecord[] = [];
    const effectiveSchoolName = schoolName.trim() || activeOrg?.name || "";
    const ownerType = activeOrgId ? ("organization" as const) : ("personal" as const);

    try {
      for (let i = 0; i < planPayloads.length; i++) {
        const plan = planPayloads[i]!;
        const existing = nextSaved[plan.key];
        if (existing?.draftSaved) continue;

        setSavingStepText(`جارٍ حفظ ${plan.tabLabel} (${i + 1} من ${planPayloads.length}) مع كامل المحتوى...`);

        let workId = existing?.workId;
        let expectedRevision = 0;
        let existingDraftContract: {
          templateId?: string;
          templateVersionId?: string;
          themeId?: string;
          fontFamily?: string;
          fieldDefinitions?: readonly ReportFieldDefinition[];
        } | null = null;

        try {
          if (!workId) {
            const created = await createWorkMut.mutateAsync({
              title: plan.title,
              type: "report",
              ownerType,
              ...(ownerType === "organization" && activeOrgId ? { organizationId: activeOrgId } : {}),
            });
            if (!created?.id) {
              throw new Error("لم يرجع الخادم معرّف العمل الجديد");
            }
            workId = created.id;
            nextSaved[plan.key] = {
              key: plan.key,
              workId,
              title: plan.title,
              draftSaved: false,
            };
            savedPlansRef.current = { ...nextSaved };
            setSavedPlans({ ...nextSaved });
          } else {
            const currentDraft = await utils.domain.reportDraft.get
              .fetch({ workItemId: workId })
              .catch(() => null);
            expectedRevision = currentDraft?.draft.revision ?? 0;
            existingDraftContract = currentDraft?.draft ?? null;
          }

          await saveReportDraftMut.mutateAsync(
            buildEtecReportDraftSaveInput({
              workItemId: workId,
              expectedRevision,
              fields: plan.fields,
              schoolName: effectiveSchoolName,
              existingDraft: existingDraftContract,
            }),
          );

          nextSaved[plan.key] = {
            key: plan.key,
            workId,
            title: plan.title,
            draftSaved: true,
          };
          savedPlansRef.current = { ...nextSaved };
          setSavedPlans({ ...nextSaved });
        } catch (err: any) {
          nextFailed.push({
            key: plan.key,
            title: plan.title,
            error: err?.message || "تعذّر حفظ محتوى الخطة في الخادم",
          });
        }
      }

      await utils.domain.work.list.invalidate();
      setFailedPlans(nextFailed);

      const completedCount = planPayloads.filter(p => nextSaved[p.key]?.draftSaved).length;
      if (nextFailed.length === 0 && completedCount === planPayloads.length) {
        toast.success(
          ownerType === "organization"
            ? `تم حفظ جميع الخطط الأربع بكامل محتواها في سحابة ${activeOrg?.name || "المدرسة"}`
            : "تم حفظ جميع الخطط الأربع بكامل محتواها كمسودات تقارير في حسابك",
        );
      } else if (completedCount > 0) {
        toast.warning(
          `تم حفظ ${completedCount} من ${planPayloads.length} خطط بكامل محتواها، وتعذّر حفظ ${nextFailed.length}. يمكنك إعادة المحاولة للباقي دون تكرار.`,
        );
      } else {
        toast.error(nextFailed[0]?.error || "تعذّر حفظ الخطط الأربع؛ أعد المحاولة.");
      }
    } finally {
      setIsSavingPlans(false);
      setSavingStepText("");
    }
  };

  const completedPlanCount = planPayloads.filter(p => savedPlans[p.key]?.draftSaved).length;
  const allFourSaved = planPayloads.length === 4 && completedPlanCount === 4;
  const activePayload = planPayloads.find(p => p.key === activePlanTab) ?? planPayloads[0];

  return (
    <section dir="rtl" className="mb-6 rounded-3xl border border-teal-200 bg-gradient-to-l from-teal-50/70 via-white to-amber-50/40 p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-xs">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <span className="inline-block rounded-full bg-teal-100 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
              مسار المدير الذكي (ETEC → 4 خطط)
            </span>
            <h2 className="text-base font-black text-slate-950 sm:text-lg" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              استيراد تقرير التقويم الخارجي (PDF) وتوليد 4 خطط قيادية تلقائياً
            </h2>
          </div>
        </div>
        {writableOrgs.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-teal-200 bg-white px-3 py-1.5 text-xs">
            <Building2 className="h-4 w-4 text-teal-700 shrink-0" />
            {writableOrgs.length === 1 ? (
              <span className="font-bold text-teal-900">نطاق الحفظ: {writableOrgs[0]?.name}</span>
            ) : (
              <label className="flex items-center gap-2 font-bold text-slate-700">
                <span>نطاق المدرسة:</span>
                <select
                  aria-label="اختيار المدرسة لحفظ خطط التقويم الخارجي"
                  value={selectedOrgId ?? ""}
                  onChange={e => {
                    const id = Number(e.target.value) || undefined;
                    setSelectedOrgId(id);
                    const picked = writableOrgs.find(o => o.id === id);
                    if (picked && !schoolName.trim()) setSchoolName(picked.name);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                >
                  <option value="">اختر المدرسة...</option>
                  {writableOrgs.map(org => (
                    <option key={org.id} value={org.id}>{org.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="etec-school-name" className="mb-1 block text-xs font-bold text-slate-700">اسم المدرسة</label>
          <input
            id="etec-school-name"
            value={schoolName}
            onChange={e => setSchoolName(e.target.value)}
            placeholder="أدخل اسم مدرستك الفعلي"
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor="etec-academic-year" className="mb-1 block text-xs font-bold text-slate-700">العام الدراسي</label>
          <input
            id="etec-academic-year"
            value={academicYear}
            onChange={e => setAcademicYear(e.target.value)}
            placeholder="مثال: 1448هـ"
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <span className="mb-1 block text-xs font-bold text-slate-700">ملف PDF لتقرير هيئة التقويم</span>
          <label
            htmlFor="etec-pdf-upload"
            className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-teal-500 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50 focus-within:ring-2 focus-within:ring-teal-600"
          >
            <Upload className="h-4 w-4 shrink-0" />
            <span className="truncate">{pdfFileName || "رفع ملف PDF التقرير"}</span>
            <input id="etec-pdf-upload" type="file" accept="application/pdf" onChange={handlePdfPick} className="sr-only" />
          </label>
        </div>
      </div>

      <div className="mt-3">
        <label htmlFor="etec-report-text" className="mb-1 block text-xs font-bold text-slate-700">
          أو الصق ملخص/نص تقرير التقويم الخارجي مباشرة
        </label>
        <textarea
          id="etec-report-text"
          value={reportText}
          onChange={e => setReportText(e.target.value)}
          rows={3}
          className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs"
          placeholder="الصق نتائج المجالات الأربعة (الإدارة المدرسية، التعليم والتعلم، نواتج التعلم، البيئة المدرسية) ونقاط القوة والضعف..."
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button disabled={extractMut.isPending || isSavingPlans || (!reportText.trim() && !pdfDataUrl)} onClick={handleGenerate}>
          {extractMut.isPending ? <Loader2 className="ml-1.5 h-4 w-4 animate-spin" /> : <FileText className="ml-1.5 h-4 w-4" />}
          تحليل التقرير وتوليد الخطط الأربعة
        </Button>
        {result && (
          <Button
            variant={allFourSaved ? "secondary" : "outline"}
            disabled={isSavingPlans || allFourSaved || needsSchoolPick}
            onClick={handleSaveAllFour}
          >
            {isSavingPlans ? (
              <Loader2 className="ml-1.5 h-4 w-4 animate-spin" />
            ) : failedPlans.length > 0 ? (
              <RefreshCw className="ml-1.5 h-4 w-4" />
            ) : (
              <Save className="ml-1.5 h-4 w-4" />
            )}
            {allFourSaved
              ? "تم حفظ الخطط الأربعة بكامل محتواها (4/4)"
              : failedPlans.length > 0
                ? `إعادة محاولة حفظ الخطط المتبقية (${completedPlanCount}/4)`
                : "حفظ الخطط الأربعة بكامل محتواها كمسودات تقارير"}
          </Button>
        )}
      </div>

      {needsSchoolPick && result && (
        <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
          تنتمي لأكثر من مدرسة: اختر المدرسة المستهدفة من القائمة أعلاه قبل حفظ الخطط الأربعة.
        </p>
      )}

      {isSavingPlans && savingStepText && (
        <div role="status" aria-live="polite" className="mt-3 flex items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span>{savingStepText}</span>
        </div>
      )}

      {failedPlans.length > 0 && (
        <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-1.5">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>تعذّر حفظ بعض الخطط في الخادم ({failedPlans.length}):</span>
          </div>
          <ul className="list-disc pr-5 space-y-0.5">
            {failedPlans.map(item => (
              <li key={item.key}>
                <strong>{item.title}:</strong> {item.error}
              </li>
            ))}
          </ul>
        </div>
      )}

      {completedPlanCount > 0 && (
        <div role="status" aria-live="polite" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3">
          <p className="text-xs font-bold text-emerald-900 mb-2">
            الخطط المحفوظة بكامل محتواها ({completedPlanCount} من {planPayloads.length}):
          </p>
          <div className="flex flex-wrap gap-2">
            {planPayloads.map(plan => {
              const saved = savedPlans[plan.key];
              if (!saved?.draftSaved) return null;
              return (
                <button
                  key={plan.key}
                  type="button"
                  onClick={() => navigate(`/work/${saved.workId}/report`)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{plan.tabLabel}</span>
                  <ExternalLink className="h-3 w-3 text-emerald-700" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {result && (
        <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              <span>المستوى المستخرج: {String(result.overallLevel ?? "قيد المراجعة")}</span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-amber-800">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>مسودات استشارية — الاعتماد البشري إلزامي (BR01)</span>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="الخطط القيادية الأربع">
            {planPayloads.map(plan => {
              const saved = savedPlans[plan.key]?.draftSaved;
              return (
                <button
                  key={plan.key}
                  type="button"
                  role="tab"
                  aria-selected={activePlanTab === plan.key}
                  onClick={() => setActivePlanTab(plan.key)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    activePlanTab === plan.key ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {saved && <CheckCircle2 className="h-3.5 w-3.5" />}
                  {plan.tabLabel}
                </button>
              );
            })}
          </div>

          {activePayload && (
            <div className="max-h-72 overflow-auto rounded-xl bg-slate-50 p-3.5 text-xs leading-6 text-slate-800 space-y-3">
              <p className="font-black text-sm text-slate-950">{activePayload.title}</p>
              {Object.entries(activePayload.fields).map(([key, text]) => (
                <div key={key} className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                  <p className="mb-1 text-[11px] font-bold text-teal-800">
                    {key === "summary"
                      ? "ملخص الخطة"
                      : key === "objectives"
                        ? "الأهداف والأولويات"
                        : key === "audience"
                          ? "الفئة المستهدفة"
                          : key === "implementation"
                            ? "الإجراءات والمبادرات التنفيذية"
                            : key === "results"
                              ? "نقاط القوة والنتائج"
                              : key === "impact"
                                ? "مؤشرات الأداء والتحقق"
                                : "التوصيات والمخاطر"}
                  </p>
                  <p className="whitespace-pre-wrap text-slate-700">{text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

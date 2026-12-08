import { z } from "zod";
import { router } from "./_core/trpc";
import { invokeLLM, type Message } from "./_core/llm";
import { aiProcedure } from "./ai-admission";
import { AI_MAX_OUTPUT_TOKENS } from "./ai-provider-policy";
import { aiResponseContent } from "./ai-contracts";

const INLINE_PDF_RE = /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/;

const extractEtecInputSchema = z.object({
  schoolName: z.string().trim().min(2).max(160),
  academicYear: z.string().trim().min(2).max(40).default("1447هـ"),
  reportText: z.string().max(40_000).optional(),
  fileDataUrl: z.string().regex(INLINE_PDF_RE).max(8_000_000).optional(),
}).refine(v => Boolean(v.reportText?.trim() || v.fileDataUrl), {
  message: "يرجى لصق نص تقرير التقويم الخارجي أو رفع ملف PDF",
});

const principalPreReviewInputSchema = z.object({
  workTitle: z.string().trim().min(2).max(200),
  workType: z.string().trim().max(80).default("evidence"),
  criterionTitle: z.string().trim().max(200).optional(),
  roleTitle: z.string().trim().max(120).default("معلم"),
  contentSummary: z.string().trim().min(10).max(8000),
});

function parseJsonStrict(raw: unknown): Record<string, unknown> {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? {});
  const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = JSON.parse(cleaned);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  return {};
}

export const etecPlanRouter = router({
  extractFromReport: aiProcedure("extractEtecReport", extractEtecInputSchema).mutation(async ({ input }) => {
    const userParts: Message["content"] = [
      {
        type: "text",
        text: `حلّل تقرير التقويم المدرسي الخارجي (هيئة تقويم التعليم والتدريب ETEC) لمدرسة "${input.schoolName}" للعام "${input.academicYear}" واستخرج المجالات والفجوات، ثم ولّد مسودات 4 خطط قيادية مترابطة.
${input.reportText ? `\nنص التقرير:\n${input.reportText.slice(0, 30_000)}` : ""}
أرجع JSON عربي صالح فقط يحتوي على:
- overallLevel (string: مثل التميز / التقدم / الانطلاق / التهيئة)
- domainSummary (array of { domain: string, level: string, strengths: array of string, gaps: array of string })
- operationalPlan ({ title: string, strategicGoals: array of { goal: string, domain: string, initiatives: array of { name: string, ownerRole: string, kpi: string, quarter: string } } })
- improvementPlan ({ title: string, priorityGaps: array of { indicatorCode: string, gap: string, rootCause: string, actions: array of string, targetMetric: string, timeline: string } })
- schoolStatusReport ({ title: string, executiveSummary: string, keyStrengths: array of string, priorityRisks: array of string })
- followupPlan ({ title: string, checkpoints: array of { period: string, focusDomain: string, verificationEvidence: string, responsibleRole: string } })`,
      },
      ...(input.fileDataUrl ? [{ type: "file_url" as const, file_url: { url: input.fileDataUrl, mime_type: "application/pdf" as const } }] : []),
    ];

    const res = await invokeLLM({
      messages: [
        { role: "system", content: "أنت خبير جودة مدرسية وتقويم مؤسسي وفق معايير هيئة تقويم التعليم والتدريب السعودية (ETEC). أرجع JSON عربي صالح فقط دون اختلاق درجات غير موجودة." },
        { role: "user", content: userParts },
      ],
      maxTokens: AI_MAX_OUTPUT_TOKENS,
      responseFormat: { type: "json_object" },
    });

    return {
      success: true as const,
      generatedAt: new Date().toISOString(),
      advisoryNotice: "مسودات مقترحة بالذكاء الاصطناعي — تخضع لمراجعة واعتماد مدير المدرسة قبل التجميد الرسمي.",
      plans: parseJsonStrict(aiResponseContent(res)),
    };
  }),

  principalPreReview: aiProcedure("principalPreReview", principalPreReviewInputSchema).mutation(async ({ input }) => {
    const res = await invokeLLM({
      messages: [
        {
          role: "system",
          content: `أنت مساعد المراجعة المبدئية لمدير المدرسة السعودية. دورك استشاري فقط (BR01): تقترح ملاحظات بناءة ونواقص توثيقية لمساعدة المدير، ولا تعتمد أو ترفض نيابةً عن المدير أبداً.
أرجع JSON عربي صالح يحتوي على:
- readinessScore (number 0-100)
- suggestedDecision ("ready_for_approval" | "needs_minor_revision" | "needs_evidence")
- strengths (array of string)
- missingItems (array of string)
- constructiveNoteForTeacher (string: رسالة مهنية محفزة جاهزة لإرسالها للمعلم)`,
        },
        {
          role: "user",
          content: `العنوان: ${input.workTitle}\nالنوع: ${input.workType}\nالدور: ${input.roleTitle}${input.criterionTitle ? `\nالمعيار: ${input.criterionTitle}` : ""}\nملخص المحتوى:\n${input.contentSummary}`,
        },
      ],
      maxTokens: 1536,
      responseFormat: { type: "json_object" },
    });

    return {
      success: true as const,
      humanApprovalRequired: true as const,
      review: parseJsonStrict(aiResponseContent(res)),
    };
  }),
});
